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
            val opts = IO.Options().apply {
                forceNew = true
                reconnection = true
            }
            // Используем полный IP-адрес из вашего лога
            mSocket = IO.socket("http://45.12.239", opts)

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
                val err = args[0] as? Exception
                Log.e("DEBUG_SOCKET", "ОШИБКА СОЕДИНЕНИЯ: ${err?.message}")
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
