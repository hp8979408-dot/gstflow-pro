#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
SDK="${ANDROID_HOME:-/opt/android-sdk}"
BT="$(ls -1 "$SDK/build-tools" | sort -V | tail -n 1)"
PLAT="$(ls -1 "$SDK/platforms" | sort -V | tail -n 1)"
BT_DIR="$SDK/build-tools/$BT"
ANDROID_JAR="$SDK/platforms/$PLAT/android.jar"
OUT="$ROOT/build"
APK_OUT="${1:-$ROOT/../dist/GSTFlow-Admin-4.2.0.apk}"
KS="${ANDROID_KEYSTORE:-$ROOT/gstflow-admin-debug.jks}"

echo "Building GSTFlow Admin APK (build-tools=$BT, platform=$PLAT)..."
rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex" "$(dirname "$APK_OUT")"

# 1. Compile & link Android resources
"$BT_DIR/aapt2" compile --dir "$ROOT/res" -o "$OUT/res.zip"
"$BT_DIR/aapt2" link \
  -I "$ANDROID_JAR" \
  --manifest "$ROOT/AndroidManifest.xml" \
  -A "$ROOT/assets" \
  --java "$OUT/gen" \
  -o "$OUT/unsigned.apk" \
  "$OUT/res.zip"

# 2. Compile Java sources
javac --release 11 -cp "$ANDROID_JAR" -d "$OUT/classes" \
  "$OUT/gen/in/gstflow/admin/R.java" \
  "$ROOT/src/in/gstflow/admin/MainActivity.java"

# 3. Convert bytecode to DEX
"$BT_DIR/d8" --lib "$ANDROID_JAR" --output "$OUT/dex" $(find "$OUT/classes" -name "*.class")

# 4. Pack classes.dex into APK
(cd "$OUT/dex" && zip -q "$OUT/unsigned.apk" classes.dex)

# 5. Zipalign
"$BT_DIR/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

# 6. Create keystore if not present (ignored by git) & sign (v1 + v2 + v3)
if [ ! -f "$KS" ]; then
  keytool -genkeypair -v -keystore "$KS" \
    -storepass android -alias gstflowadmin -keypass android \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Ankit Patel,O=GSTFlow Pro,C=IN" >/dev/null 2>&1
fi
"$BT_DIR/apksigner" sign \
  --ks "$KS" --ks-pass pass:android --key-pass pass:android \
  --out "$APK_OUT" "$OUT/aligned.apk"

"$BT_DIR/apksigner" verify "$APK_OUT"
ls -lh "$APK_OUT"
echo "SUCCESS: $APK_OUT"
