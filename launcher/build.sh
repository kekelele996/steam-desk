#!/bin/bash
# 在本机重建菜单栏应用，需安装 Xcode 或 Command Line Tools。
set -eu
cd "$(dirname "$0")"
# 先在本机临时目录内签名，避免云盘为应用包自动加上 Finder 元数据。
tmp=$(/usr/bin/mktemp -d "$(/usr/bin/getconf DARWIN_USER_TEMP_DIR)steam-desk-build.XXXXXXXX")
trap '/bin/rm -r "$tmp"' EXIT
app="$tmp/游戏采购台.app"
export MACOSX_DEPLOYMENT_TARGET=14.0
/usr/bin/plutil -lint Info.plist
mkdir -p "$tmp/Gamepad.iconset" "$app/Contents/MacOS" "$app/Contents/Resources"
cp Info.plist "$app/Contents/Info.plist"
/usr/bin/xcrun swiftc -module-cache-path "$tmp/cache" -O -parse-as-library LocalService.swift App.swift -o "$app/Contents/MacOS/SteamDesk"
/usr/bin/xcrun swift -module-cache-path "$tmp/cache" Icon.swift "$tmp/Gamepad.iconset"
/usr/bin/iconutil --convert icns "$tmp/Gamepad.iconset" --output "$app/Contents/Resources/Gamepad.icns"
/usr/bin/codesign --force --sign - "$app"
/usr/bin/codesign --verify --strict "$app"
/usr/bin/ditto "$app" "../游戏采购台.app"
/usr/bin/codesign --verify "../游戏采购台.app"
