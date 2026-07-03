package com.example.trashtrasker

import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import com.example.trashtrasker.databinding.ActivityMainBinding
import com.example.trashtrasker.viewmodel.MapViewModel

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private val viewModel: MapViewModel by viewModels {
        androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.getInstance(application)
    }

    // Ссылки на созданные модули-менеджеры
    private var mapManager: MapManager? = null
    private var socketManager: SocketManager? = null
    private var authManager: GoogleAuthManager? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // 1. Инициализируем View Binding
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        val tokenManager = TokenManager(this)
        tokenManager.clearToken()

        // --- ГООГЛ ОТКЛЮЧЕН ---
        // Скрываем кнопку авторизации, так как она нам сейчас не нужна
        binding.btnGoogleSignIn.visibility = android.view.View.GONE

        // Сразу запускаем карту и сокеты без всяких проверок
        startAppLogic()
        // ----------------------

        /* Старый код авторизации пока закомментируем:
        authManager = GoogleAuthManager(this, binding.btnGoogleSignIn, tokenManager) {
            startAppLogic()
        }
        lifecycle.addObserver(authManager!!)
        */
    }


    /**
     * Запуск основной логики приложения после успешной авторизации
     */
    private fun startAppLogic() {
        // Инициализируем модуль Карты
        mapManager = MapManager(this, binding, viewModel)
        lifecycle.addObserver(mapManager!!)

        // Инициализируем модуль Веб-сокетов
        socketManager = SocketManager(this) {
            // Коллбэк: когда из сокета ("points_updated") прилетает сигнал,
            // мы просим карту обновить маркеры
            mapManager?.refreshData()
        }
        lifecycle.addObserver(socketManager!!)
    }

    /**
     * Перехватываем ответ пользователя на запрос разрешений GPS
     * и передаем его в MapManager
     */
    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            // Если пользователь дал разрешение, активируем слой геолокации на карте
            mapManager?.enableLocation()
        }
    }
}
