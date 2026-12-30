# Firebase push setup

Push status stays `NOT_CONFIGURED` until every step below is done. The app must not show a successful push before that.

## Android

1. Create a Firebase project and add an Android app with package `com.tradexa.mobile`.
2. Download `google-services.json` into `mobile/tradexa-android/app/`. Do not commit it.
3. Add the Google services classpath and the `com.google.gms.google-services` plugin only in a build that has that file.
4. Add `com.google.firebase:firebase-messaging` to the app dependencies.
5. Register a `FirebaseMessagingService` that calls `WatchdogMessage.parse` for data messages and `PushIdentity.register` on token refresh. Pass the token to `POST /api/mobile/push/register` with the dashboard bearer token. Do not log the raw token.
6. Set `FIREBASE_CONFIGURED` to `true` only in that build.
7. On Android 13 and later, request `POST_NOTIFICATIONS`. The Alerts screen already does this.
8. Notification channels `tradexa-critical`, `tradexa-warning`, `tradexa-success`, and `tradexa-information` are created at startup.
9. A notification tap opens the app with the alert text. The local test button creates a phone-local notification and does not send a push.

## Server

1. Create a Firebase service account with Firebase Cloud Messaging permission.
2. Store the JSON outside this repository. `FCM_SERVICE_ACCOUNT_FILE` must be an absolute path outside the source tree.
3. Do not put the private key in the APK, source, or logs.
4. Set `TRADEXA_WATCHDOG_ENABLED=true` only when the dashboard should start the 60-second read-only check. That check does not change supervisor recovery rules and does not start or stop processes.
5. Set `TRADEXA_PUSH_TEST=true` only while sending a test message. Leave it unset for normal operation.
6. The phone registration route is `POST /api/mobile/push/register`. It uses the same phone peer, host, origin, and bearer checks as collector resume. The response contains `tokenRef`, not the device token.

## Laptop power

The Windows watchdog cannot send a push after the laptop is powered off. A later VPS monitor can call `externalHostView` when the laptop's own report goes silent. That silence is not a message from the powered-off machine.
