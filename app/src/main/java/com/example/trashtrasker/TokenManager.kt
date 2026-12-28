package com.example.trashtrasker // Укажите ваш package

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

class TokenManager(context: Context) {

    private val masterKey = MasterKey.Builder(context)
        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
        .build()

    private val prefs = EncryptedSharedPreferences.create(
        context,
        "secure_auth_prefs",
        masterKey,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    // Сохранить JWT токен, полученный от вашего сервера
    fun saveToken(token: String) {
        prefs.edit().remove("offline_email").remove("driver_view").putString("JWT_TOKEN", token).apply()
    }

    // Получить токен для отправки в заголовках
    fun getToken(): String? {
        return prefs.getString("JWT_TOKEN", null)
    }

    fun rememberAccount(email: String, driver: Boolean) {
        prefs.edit().putString("offline_email", email).putBoolean("driver_view", driver).apply()
    }

    fun savedDriverView() = prefs.getBoolean("driver_view", false)

    fun savedAccount(): String? = prefs.getString("offline_email", null)

    // Удалить токен (Log Out)
    fun clearToken() {
        prefs.edit().remove("JWT_TOKEN").remove("offline_email").remove("driver_view").apply()
    }
}
