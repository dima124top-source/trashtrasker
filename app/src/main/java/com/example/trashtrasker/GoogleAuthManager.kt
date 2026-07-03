package com.example.trashtrasker

import android.util.Log
import android.view.View
import android.widget.Button
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.lifecycleScope
import com.example.trashtrasker.api.AuthRequest
import com.example.trashtrasker.api.RetrofitClient
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.launch

class GoogleAuthManager(
    private val activity: AppCompatActivity,
    private val btnGoogleSignIn: Button,
    private val tokenManager: TokenManager,
    private val onAuthSuccess: () -> Unit
) : DefaultLifecycleObserver {

    private val googleWebClientId = "://googleusercontent.com"

    override fun onCreate(owner: LifecycleOwner) {
        // Проверяем авторизацию при старте
        val savedToken = tokenManager.getToken()
        if (savedToken.isNullOrEmpty()) {
            btnGoogleSignIn.visibility = View.VISIBLE
            btnGoogleSignIn.setOnClickListener { signInWithGoogle() }
        } else {
            btnGoogleSignIn.visibility = View.GONE
            onAuthSuccess()
        }
    }

    private fun signInWithGoogle() {
        val credentialManager = CredentialManager.create(activity)
        val googleIdOption = GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(false)
            .setServerClientId(googleWebClientId)
            .setAutoSelectEnabled(true)
            .build()

        val request = GetCredentialRequest.Builder()
            .addCredentialOption(googleIdOption)
            .build()

        activity.lifecycleScope.launch {
            try {
                val result = credentialManager.getCredential(activity, request)
                val credential = result.credential
                if (credential is GoogleIdTokenCredential) {
                    val idToken = credential.idToken
                    val apiService = RetrofitClient.getApiService(activity)
                    val authRequest = AuthRequest(idToken)
                    val response = apiService.authWithGoogle(authRequest)

                    if (response.isSuccessful && response.body() != null) {
                        val serverJwtToken = response.body()!!.token
                        tokenManager.saveToken(serverJwtToken)
                        btnGoogleSignIn.visibility = View.GONE
                        Toast.makeText(activity, "Вход выполнен успешно!", Toast.LENGTH_SHORT).show()
                        onAuthSuccess()
                    } else {
                        Toast.makeText(activity, "Ошибка сервера", Toast.LENGTH_SHORT).show()
                    }
                }
            } catch (e: Exception) {
                Log.e("AUTH_ERROR", "Ошибка: ${e.message}")
                Toast.makeText(activity, "Вход отменен или произошла ошибка", Toast.LENGTH_SHORT).show()
            }
        }
    }
}
