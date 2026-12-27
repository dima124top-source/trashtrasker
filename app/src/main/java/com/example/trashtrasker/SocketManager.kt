package com.example.trashtrasker

import android.util.Log
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import io.socket.client.IO
import io.socket.client.Socket
import java.lang.Exception

class SocketManager(
    private val activity: AppCompatActivity,
    private val onPointsUpdated: () -> Unit
) : DefaultLifecycleObserver {

    private lateinit var mSocket: Socket

    override fun onCreate(owner: LifecycleOwner) {
        try {
            Log.d("DEBUG_SOCKET", "Начинаю настройку сокета...")
            val key = TokenManager(activity).getToken() ?: return
            val opts = IO.Options().apply {
                extraHeaders = buildMap {
                    put("Authorization", listOf("Bearer $key"))
                    if (BuildConfig.BETA_KEY.isNotEmpty()) put("X-Tracker-Test", listOf(BuildConfig.BETA_KEY))
                }
                forceNew = true
                reconnection = true
            }
            mSocket = IO.socket(BuildConfig.SERVER_URL, opts)

            mSocket.on(Socket.EVENT_CONNECT) {
                Log.d("DEBUG_SOCKET", "УРА! Соединение установлено!")
            }

            mSocket.on("points_updated") {
                activity.runOnUiThread {
                    Log.d("DEBUG_SOCKET", "Пришло обновление из базы!")
                    onPointsUpdated()
                }
            }

            mSocket.on(Socket.EVENT_CONNECT_ERROR) { args ->
                val error = args.firstOrNull() as? Throwable
                Log.e("DEBUG_SOCKET", "Ошибка Socket.IO при подключении к ${BuildConfig.SERVER_URL}", error)
            }

            Log.d("DEBUG_SOCKET", "Пытаюсь подключиться к сокету...")
            mSocket.connect()
        } catch (e: Exception) {
            Log.e("DEBUG_SOCKET", "Ошибка при инициализации сокета: ${e.message}")
        }
    }

    override fun onDestroy(owner: LifecycleOwner) {
        if (::mSocket.isInitialized) {
            mSocket.disconnect()
            mSocket.off("points_updated")
            Log.d("DEBUG_SOCKET", "Сокет успешно отключен")
        }
    }
}
