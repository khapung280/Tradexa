package com.tradexa.mobile.fcm

import com.tradexa.mobile.BuildConfig

object FcmStatus {
    fun configured(): Boolean = BuildConfig.FIREBASE_CONFIGURED

    fun message(): String = if (configured()) {
        "Firebase Cloud Messaging is configured."
    } else {
        "Push status NOT_CONFIGURED. Firebase Cloud Messaging is not active, and no push has been sent."
    }
}
