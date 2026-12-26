package com.example.trashtrasker

import android.content.pm.PackageManager
import android.os.Bundle
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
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

        org.maplibre.android.MapLibre.getInstance(applicationContext)
        // 1. Инициализируем View Binding
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(binding.root) { view, insets ->
            val bars = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            androidx.core.view.WindowInsetsCompat.CONSUMED
        }
        binding.mapView.onCreate(savedInstanceState)

        val tokens = TokenManager(this)
        if (tokens.getToken().isNullOrBlank()) connect(tokens) else startAppLogic(savedInstanceState == null)
    }

    private fun connect(tokens: TokenManager) {
        val input = android.widget.EditText(this).apply {
            hint = "Ключ телефона"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSaveEnabled = false
        }
        val popup = androidx.appcompat.app.AlertDialog.Builder(this)
            .setTitle("Подключение к ригу")
            .setMessage("Введите ключ телефона. Пароль сайта здесь не нужен.")
            .setView(input).setCancelable(false)
            .setPositiveButton("Подключить", null)
            .setNegativeButton("Выйти") { _, _ -> finish() }.show()
        val button = popup.getButton(android.app.AlertDialog.BUTTON_POSITIVE)
        button.setOnClickListener {
            val key = input.text.toString().trim()
            if (!Regex("[A-Za-z0-9_-]{22,64}").matches(key)) {
                input.error = "Проверьте ключ телефона"
                return@setOnClickListener
            }
            button.isEnabled = false
            lifecycleScope.launch {
                val status = withContext(Dispatchers.IO) {
                    try {
                        val request = okhttp3.Request.Builder().url(BuildConfig.SERVER_URL + "health")
                            .header("Authorization", "Bearer $key").build()
                        okhttp3.OkHttpClient.Builder().followRedirects(false).build()
                            .newCall(request).execute().use { it.code }
                    } catch (_: java.io.IOException) { 0 }
                }
                button.isEnabled = true
                if (status == 200) {
                    tokens.saveToken(key)
                    popup.dismiss()
                    startAppLogic(true)
                } else input.error = if (status == 401) "Неверный ключ" else if (BuildConfig.SERVER_URL.startsWith("https")) "Проверьте домашний Wi-Fi и адрес рига" else "Проверьте USB и SSH-туннель"
            }
        }
    }

    private fun startAppLogic(firstLaunch: Boolean) {
        // Инициализируем модуль Карты
        mapManager = MapManager(this, binding, viewModel, firstLaunch)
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
        if (requestCode == 1 && grantResults.any { it == PackageManager.PERMISSION_GRANTED }) {
            // Если пользователь дал разрешение, активируем слой геолокации на карте
            mapManager?.enableLocation()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        binding.mapView.onSaveInstanceState(outState)
    }

    override fun onLowMemory() {
        super.onLowMemory()
        binding.mapView.onLowMemory()
    }
}
