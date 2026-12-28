package com.example.trashtrasker

import android.content.pm.PackageManager
import android.os.Bundle
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import com.example.trashtrasker.api.*
import android.widget.*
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
    private val api by lazy { RetrofitClient.getApiService(this) }
    private val tokens by lazy { TokenManager(this) }
    var email = ""
        private set
    private var dialog: androidx.appcompat.app.AlertDialog? = null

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

        if (tokens.getToken()?.startsWith("tt_") == true) {
            checkSession(savedInstanceState == null)
        } else {
            viewModel.reset()
            tokens.clearToken()
            connect()
        }
    }

    private fun checkSession(first: Boolean) {
        lifecycleScope.launch {
            val response = try { api.account() } catch (_: java.io.IOException) { null }
            val account = response?.body()
            when {
                account != null -> {
                    email = account.email
                    startAppLogic(first, account.role == "driver")
                }
                response?.code() == 401 || response?.code() == 403 -> {
                    viewModel.reset()
                    tokens.clearToken()
                    connect()
                }
                (response == null || response.code() >= 500) && tokens.savedAccount() != null && viewModel.restore() -> {
                    email = tokens.savedAccount().orEmpty()
                    startAppLogic(first, tokens.savedDriverView())
                }
                else -> dialog = androidx.appcompat.app.AlertDialog.Builder(this@MainActivity)
                    .setMessage("Не удалось проверить вход. Проверьте подключение к серверу.")
                    .setPositiveButton("Повторить") { _, _ -> checkSession(first) }
                    .setNegativeButton("Закрыть") { _, _ -> finish() }
                    .setCancelable(false).show()
            }
        }
    }

    private fun connect() {
        val address = EditText(this).apply {
            hint = "Электронная почта"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
            setSingleLine()
        }
        val password = EditText(this).apply {
            hint = "Пароль (10–128 символов)"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            setSingleLine()
            isSaveEnabled = false
        }
        val error = TextView(this).apply { setTextColor(0xffb3261e.toInt()) }
        val submit = Button(this).apply { text = "Войти" }
        val toggle = Button(this, null, android.R.attr.borderlessButtonStyle).apply {
            text = "Создать аккаунт"
        }
        val recover = Button(this, null, android.R.attr.borderlessButtonStyle).apply {
            text = "Забыли пароль?"
            setOnClickListener {
                val mail = address.text.toString().trim()
                if (!android.util.Patterns.EMAIL_ADDRESS.matcher(mail).matches())
                    address.error = "Введите почту для восстановления"
                else emailDialog(mail, false) { password.setText(""); error.text = "Пароль изменён. Войдите снова." }
            }
        }
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val pad = (20 * resources.displayMetrics.density).toInt()
            setPadding(pad, pad, pad, pad)
            listOf(address, password, error, submit, toggle, recover).forEach { addView(it, -1, -2) }
        }
        val popup = androidx.appcompat.app.AlertDialog.Builder(this)
            .setTitle("Вход в TrashTracker")
            .setView(ScrollView(this).apply { addView(form) })
            .setOnCancelListener { finish() }.show()
        dialog = popup
        var signup = false
        toggle.setOnClickListener {
            signup = !signup
            recover.visibility = if (signup) android.view.View.GONE else android.view.View.VISIBLE
            popup.setTitle(if (signup) "Регистрация" else "Вход в TrashTracker")
            submit.text = if (signup) "Зарегистрироваться" else "Войти"
            toggle.text = if (signup) "Уже есть аккаунт" else "Создать аккаунт"
            error.text = ""
        }
        submit.setOnClickListener {
            val data = Credentials(address.text.toString().trim(), password.text.toString())
            if (!android.util.Patterns.EMAIL_ADDRESS.matcher(data.email).matches()) {
                address.error = "Проверьте адрес почты"
                return@setOnClickListener
            }
            if (data.password.length !in 10..128 || data.password.isBlank()) {
                password.error = "Введите от 10 до 128 символов"
                return@setOnClickListener
            }
            submit.isEnabled = false
            toggle.isEnabled = false
            error.text = "Подключение…"
            lifecycleScope.launch {
                val response = try {
                    if (signup) api.register(data) else api.login(data)
                } catch (_: java.io.IOException) { null }
                if (!popup.isShowing) return@launch
                val session = response?.body()
                if (session != null) {
                    tokens.saveToken(session.token)
                    email = session.email
                    popup.dismiss()
                    startAppLogic(true, session.role == "driver")
                    if (signup) emailDialog(email,true) {
                        Toast.makeText(this@MainActivity,"Почта подтверждена",Toast.LENGTH_SHORT).show()
                    }
                } else {
                    submit.isEnabled = true
                    toggle.isEnabled = true
                    error.text = when (response?.code()) {
                        400 -> "Проверьте почту и пароль"
                        401 -> "Неверная почта или пароль"
                        409 -> "Почта уже зарегистрирована. Выберите вход."
                        403 -> "Аккаунт заблокирован администратором"
                        429 -> "Слишком много попыток. Повторите через минуту."
                        else -> "Не удалось подключиться. Проверьте сервер и соединение."
                    }
                }
            }
        }
    }

    fun logout(button: Button) {
        button.isEnabled = false
        lifecycleScope.launch {
            val ok = try { api.logout().isSuccessful } catch (_: java.io.IOException) { false }
            viewModel.reset()
            tokens.clearToken()
            if (!ok) Toast.makeText(this@MainActivity, "Выход только на устройстве. Сервер недоступен.", Toast.LENGTH_LONG).show()
            recreate()
        }
    }

    override fun onDestroy() {
        dialog?.dismiss()
        super.onDestroy()
    }

    private fun startAppLogic(firstLaunch: Boolean, driver: Boolean) {
        tokens.rememberAccount(email, driver)
        viewModel.open()
        lifecycleScope.launch {
            viewModel.sync.collect { state ->
                if (state.revoked && !isFinishing && !isDestroyed) {
                    tokens.clearToken()
                    Toast.makeText(this@MainActivity, "Войдите в аккаунт заново", Toast.LENGTH_LONG).show()
                    recreate()
                }
            }
        }
        // Инициализируем модуль Карты
        mapManager = MapManager(this, binding, viewModel, firstLaunch, driver)
        lifecycle.addObserver(mapManager!!)

        // Инициализируем модуль Веб-сокетов
        socketManager = SocketManager(this, viewModel::onConnection, viewModel::fetchMarkers)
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
