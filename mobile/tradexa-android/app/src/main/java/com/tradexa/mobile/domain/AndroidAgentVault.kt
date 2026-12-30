package com.tradexa.mobile.domain

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

class AndroidAgentVault(context: Context) : AgentCredentialVault {
    private val preferences = EncryptedSharedPreferences.create(
        context,
        "tradexa_agent_device",
        MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )

    override fun read(): String? = preferences.getString(KEY, null)

    override fun save(token: String) {
        preferences.edit().putString(KEY, token).apply()
    }

    override fun clear() {
        preferences.edit().remove(KEY).apply()
    }

    private companion object {
        const val KEY = "device"
    }
}
