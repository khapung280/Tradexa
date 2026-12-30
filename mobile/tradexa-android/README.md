# Tradexa Mobile Control Center

Native Android foundation for read-only DEMO monitoring. It does not submit orders and does not start the collector.

## Requirements

- JDK 17 or 21
- Android SDK 35 and build-tools 35.0.0
- `ANDROID_HOME` pointing at the SDK

## Build

From `mobile/tradexa-android`:

```
gradlew.bat :app:testDebugUnitTest :app:assembleDebug
```

The debug APK is written to:

`app/build/outputs/apk/debug/app-debug.apk`

Install on a device that already has the Tailscale app connected:

```
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

## Connection

Open Settings, then Connection setup. Enter the dashboard base URL and, if you use protected actions, the dashboard bearer token. The token is stored with Android Keystore-backed encrypted preferences. It is not placed in source code.

This build allows cleartext HTTP only for `localhost` and `127.0.0.1`. A private Tailscale `http://` address can be saved when it is a private address, but Android will block that HTTP call until a rebuild adds that exact host to the network security config. Do not turn on unrestricted cleartext. Put the private address in a copy of the config at `app/src/debug/res/xml/` and `app/src/release/res/xml/`. Git ignores both copies.

The backend still accepts only the configured phone peer, host, and origin. This app does not bypass those checks.

## Not included

- Remote collector resume submission
- Firebase Cloud Messaging delivery until `FIREBASE.md` is completed. Push status remains `NOT_CONFIGURED`.
- Broker order entry

`FIREBASE_CONFIGURED` is false. Push messaging stays inactive until a separate Firebase module is configured.
