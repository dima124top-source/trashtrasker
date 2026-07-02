package com.example.trashtrasker.api

import android.content.Context
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import com.example.trashtrasker.TokenManager


object RetrofitClient {
    // ВАЖНО: Слеш в конце обязателен
    private const val BASE_URL = "http://45.12.239.104:5000/"

    @Volatile
    private var retrofit: Retrofit? = null
    @Volatile
    private var apiServiceInstance: MapApiService? = null

    // 1. Функция для получения или создания Retrofit клиента
    private fun getClient(context: Context): Retrofit {
        return retrofit ?: synchronized(this) {
            retrofit ?: run {
                val tokenManager = TokenManager(context.applicationContext)

                // Логгер (чтобы видеть запросы в Logcat)
                val logging = HttpLoggingInterceptor().apply {
                    level = HttpLoggingInterceptor.Level.BODY
                }

                // Перехватчик, который автоматически добавляет токен в каждый запрос
                val authInterceptor = okhttp3.Interceptor { chain ->
                    val originalRequest = chain.request()
                    val token = tokenManager.getToken()

                    val requestBuilder = originalRequest.newBuilder()
                    if (!token.isNullOrEmpty()) {
                        requestBuilder.addHeader("Authorization", "Bearer $token")
                    }

                    chain.proceed(requestBuilder.build())
                }

                // Создаем клиент OkHttp с логгером и авторизацией
                val client = OkHttpClient.Builder()
                    .addInterceptor(authInterceptor)
                    .addInterceptor(logging)
                    .build()

                // Создаем сам Retrofit
                val instance = Retrofit.Builder()
                    .baseUrl(BASE_URL)
                    .client(client)
                    .addConverterFactory(GsonConverterFactory.create())
                    .build()

                retrofit = instance
                instance
            }
        }
    }

    // 2. Метод для безопасного получения MapApiService из любого места (Activity, Fragment, ViewModel)
    fun getApiService(context: Context): MapApiService {
        return apiServiceInstance ?: synchronized(this) {
            apiServiceInstance ?: run {
                val instance = getClient(context).create(MapApiService::class.java)
                apiServiceInstance = instance
                instance
            }
        }
    }
}

