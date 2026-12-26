"""Seal 1.13.1 -> 'locked' build: newer verified yt-dlp inside, every update check pointed at a dead address.
python make_locked.py <official.apk> <yt-dlp> <out_unsigned.apk>"""
import hashlib, struct, sys, zipfile, zlib

src, ytdlp, out = sys.argv[1:4]
OLD, NEW = b"api.github.com", b"0.0.0.0:1/dead"     # same length -> dex offsets unchanged
assert len(OLD) == len(NEW)


def patch_dex(d: bytes) -> bytes:
    n = d.count(OLD)
    d = d.replace(OLD, NEW)
    d = bytearray(d)
    d[12:32] = hashlib.sha1(bytes(d[32:])).digest()            # dex signature
    d[8:12] = struct.pack("<I", zlib.adler32(bytes(d[12:])))  # dex checksum
    print("dex: replaced", n, "update addresses")
    return bytes(d)


zin = zipfile.ZipFile(src)
with zipfile.ZipFile(out, "w") as zout:
    for info in zin.infolist():
        name = info.filename
        if name.startswith("META-INF/") and name.split("/")[-1].upper().endswith((".SF", ".RSA", ".DSA", ".EC", "MANIFEST.MF")):
            continue                                            # old signature
        data = zin.read(name)
        if name == "classes.dex":
            data = patch_dex(data)
        elif name == "res/Nc":                                 # bundled yt-dlp zipapp (raw resource)
            data = open(ytdlp, "rb").read()
            print("yt-dlp: swapped", len(data), "bytes")
        zi = zipfile.ZipInfo(name, date_time=info.date_time)
        zi.compress_type = info.compress_type
        zi.external_attr = info.external_attr
        zout.writestr(zi, data)
print("written", out)
