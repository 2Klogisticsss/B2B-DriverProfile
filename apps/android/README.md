# แอป Android (APK) ของ 2K Driver Profile

แอปนี้เป็นตัวห่อเว็บแบบ Trusted Web Activity (TWA) — เปิดเว็บ
https://2klogistics-b2b-driverprofile.pages.dev เต็มจอผ่าน Chrome ในเครื่อง ไม่มีแถบที่อยู่
แก้เว็บแล้ว deploy ตามปกติ แอปในเครื่องพนักงานได้ของใหม่เองทันที **ไม่ต้องสร้าง APK ใหม่**

ต้องสร้าง APK ใหม่ (และขยับ `appVersionCode` ใน `twa-manifest.json` + `app/build.gradle`) เฉพาะตอนเปลี่ยน
ชื่อแอป ไอคอน โดเมน หรือทางลัด (shortcuts) เท่านั้น

## กุญแจเซ็นแอป (สำคัญ)

- อยู่ที่ `C:\Users\ADMIN\2k-driver-android-key\` (`release.keystore` + `keystore-password.txt`) — **ไม่อยู่ใน git**
- สำรองทั้งโฟลเดอร์ไว้ที่ปลอดภัย ถ้าหาย APK รุ่นถัดไปจะติดตั้งทับของเดิมไม่ได้ ต้องถอนแล้วลงใหม่ทุกเครื่อง
  และต้องแก้ `apps/web/public/.well-known/assetlinks.json` เป็นลายนิ้วมือกุญแจใหม่
- ลายนิ้วมือ SHA-256 ของกุญแจปัจจุบันอยู่ใน `assetlinks.json` (เปิดเผยได้ ไม่ใช่ความลับ)

## สร้าง APK

ใช้ JDK ที่มากับ Android Studio และ Android SDK ในเครื่อง (Git Bash):

```sh
cd apps/android
printf 'sdk.dir=C\\:\\\\Users\\\\ADMIN\\\\AppData\\\\Local\\\\Android\\\\Sdk\n' > local.properties
export JAVA_HOME="D:/Program Files/Android/Android Studio/jbr"
./gradlew.bat assembleRelease
BT=~/AppData/Local/Android/Sdk/build-tools/36.1.0
KEY=~/2k-driver-android-key
OUT=app/build/outputs/apk/release
"$BT/zipalign.exe" -f -p 4 $OUT/app-release-unsigned.apk $OUT/aligned.apk
"$BT/apksigner.bat" sign --ks $KEY/release.keystore --ks-key-alias driverprofile \
  --ks-pass file:$KEY/keystore-password.txt --out $OUT/2k-driver.apk $OUT/aligned.apk
```

หน้าเปิดของแอป (`res/drawable-*/splash.png`) ตั้งใจให้เป็นรูปโปร่งใส 1x1 — เหลือแค่พื้นสี `#060B12`
ต่อเข้ากับหน้าโหลดของเว็บพอดี (เดิมเป็นโลโก้วงกลมใหญ่เต็มจอ ซ้อนกับหน้าโหลดของเว็บเป็นสองหน้า)
ถ้าสร้างโปรเจกต์ใหม่ด้วย bubblewrap ต้องทำซ้ำ

โปรเจกต์นี้สร้างด้วย `@bubblewrap/core` จาก manifest ของเว็บ (package `th.co.twoklogistics.driverprofile`)
