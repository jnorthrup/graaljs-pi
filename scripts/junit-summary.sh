#!/bin/sh
# Markdown summary of a node:test junit report, for $GITHUB_STEP_SUMMARY.
# Stock tools only (grep, awk).
f=${1:?usage: junit-summary.sh junit.xml}
if [ ! -f "$f" ]; then
	echo "No test report at \`$f\`: the build failed before the tests ran (see the log)."
	exit 0
fi
tests=$(grep -c '<testcase' "$f")
failed=$(grep -c '<failure' "$f")
skipped=$(grep -c '<skipped' "$f")
echo "### graal-pi on GraalNode: $((tests - failed - skipped)) passed, $failed failed, $skipped skipped"
echo
echo "| result | test | seconds |"
echo "|---|---|---|"
/usr/bin/awk '
	function flush() { if (name != "") printf "| %s | %s | %s |\n", state, name, secs; name = "" }
	/<testcase / {
		flush()
		name = $0; sub(/.*<testcase name="/, "", name); sub(/".*/, "", name)
		secs = $0; sub(/.* time="/, "", secs); sub(/".*/, "", secs)
		state = "pass"
	}
	/<failure/ { state = "**FAIL**" }
	/<skipped/ { state = "skip" }
	END { flush() }
' "$f"
