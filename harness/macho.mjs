// The dylibs a Mach-O executable loads, read from its load commands, so the
// linkage check needs no otool (a Command Line Tools shim a stock Mac lacks).
import { readFileSync } from "node:fs";

const LC_REQ_DYLD = 0x80000000;
const DYLIB_CMDS = new Set([0xc /* LOAD_DYLIB */, 0x20 /* LAZY_LOAD */, 0x18 | LC_REQ_DYLD /* WEAK */, 0x1f | LC_REQ_DYLD /* REEXPORT */, 0x23 | LC_REQ_DYLD /* UPWARD */]);
const LC_RPATH = 0x1c | LC_REQ_DYLD;
const CPU_ARM64 = 0x0100000c;
const CPU_X86_64 = 0x01000007;

function cstr(buf, at) {
	const end = buf.indexOf(0, at);
	return buf.toString("utf8", at, end === -1 ? buf.length : end);
}

function thin(buf) {
	if (buf.readUInt32LE(0) !== 0xfeedfacf) throw new Error("not a 64-bit Mach-O image");
	const ncmds = buf.readUInt32LE(16);
	const dylibs = [];
	const rpaths = [];
	let at = 32;
	for (let i = 0; i < ncmds; i++) {
		const cmd = buf.readUInt32LE(at);
		const size = buf.readUInt32LE(at + 4);
		if (DYLIB_CMDS.has(cmd)) dylibs.push(cstr(buf, at + buf.readUInt32LE(at + 8)));
		else if (cmd === LC_RPATH) rpaths.push(cstr(buf, at + buf.readUInt32LE(at + 8)));
		at += size;
	}
	return { dylibs, rpaths };
}

/** { dylibs, rpaths } of the slice for this machine (thin or universal binary). */
export function machoLinks(path, arch = process.arch) {
	const buf = readFileSync(path);
	const magic = buf.readUInt32BE(0);
	if (magic !== 0xcafebabe && magic !== 0xcafebabf) return thin(buf);
	const want = arch === "arm64" ? CPU_ARM64 : CPU_X86_64;
	const wide = magic === 0xcafebabf;
	for (let i = 0, at = 8; i < buf.readUInt32BE(4); i++, at += wide ? 32 : 20) {
		if (buf.readUInt32BE(at) !== want) continue;
		const offset = wide ? Number(buf.readBigUInt64BE(at + 8)) : buf.readUInt32BE(at + 8);
		const size = wide ? Number(buf.readBigUInt64BE(at + 16)) : buf.readUInt32BE(at + 12);
		return thin(buf.subarray(offset, offset + size));
	}
	throw new Error(`no ${arch} slice in ${path}`);
}

/** Dylibs outside the operating system (/usr/lib, /System) and the image's own @rpath. */
export function foreignDylibs(path) {
	return machoLinks(path).dylibs.filter((d) => !/^(\/usr\/lib\/|\/System\/Library\/|@rpath\/|@loader_path\/|@executable_path\/)/.test(d));
}
