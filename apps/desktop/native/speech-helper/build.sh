#!/bin/bash
set -eu
cd "$(dirname "$0")"
mkdir -p ../../out/native
for arch in arm64 x86_64; do
 xcrun swiftc -O -target "$arch-apple-macos12.0" main.swift -o "../../out/native/$arch" -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Info.plist
done
lipo -create ../../out/native/{arm64,x86_64} -output ../../out/native/speech-helper
rm ../../out/native/arm64 ../../out/native/x86_64
codesign -s - -f ../../out/native/speech-helper
