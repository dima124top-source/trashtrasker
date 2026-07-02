package com.example.trashtrasker

import com.example.trashtrasker.api.MapApiService
import com.example.trashtrasker.api.AuthRequest
import com.example.trashtrasker.api.AuthResponse
import org.osmdroid.views.overlay.mylocation.MyLocationNewOverlay
import org.osmdroid.views.overlay.mylocation.GpsMyLocationProvider

import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.BitmapDrawable
import android.location.Location
import android.os.Bundle
import android.preference.PreferenceManager
import android.util.Log
import android.widget.Button
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.example.trashtrasker.api.RetrofitClient
import com.example.trashtrasker.api.UpdateFuelRequest
import com.example.trashtrasker.databinding.ActivityMainBinding
import com.example.trashtrasker.models.MapPoint
import com.example.trashtrasker.viewmodel.MapViewModel
import com.google.android.gms.location.LocationServices
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.osmdroid.config.Configuration
import org.osmdroid.tileprovider.tilesource.TileSourceFactory
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.overlay.FolderOverlay
import org.osmdroid.views.overlay.Marker
import org.osmdroid.views.overlay.infowindow.MarkerInfoWindow

import android.view.View





class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private lateinit var myLocationOverlay: MyLocationNewOverlay
    private val viewModel: MapViewModel by viewModels {
        androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.getInstance(application)
    }

    private val LOCATION_PERMISSION_REQUEST_CODE = 1
    private lateinit var mSocket: io.socket.client.Socket
    // Хранилище для быстрого доступа к маркерам по ID площадки
    private val markersCache = HashMap<Int, Marker>()
    private lateinit var tokenManager: TokenManager
    private lateinit var btnGoogleSignIn: android.widget.Button





    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)



        // 1. СНАЧАЛА ОБЯЗАТЕЛЬНО ИНИЦИАЛИЗИРУЕМ BINDING
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        // 2. Инициализируем менеджер токенов и кнопку
        tokenManager = TokenManager(this)
        btnGoogleSignIn = binding.btnGoogleSignIn // или findViewById если кнопка не в binding
        tokenManager.clearToken()
        // 3. И только теперь проверяем авторизацию
        val savedToken = tokenManager.getToken()
        if (savedToken.isNullOrEmpty()) {
            btnGoogleSignIn.visibility = View.VISIBLE
            btnGoogleSignIn.setOnClickListener { signInWithGoogle() }
        } else {
            btnGoogleSignIn.visibility = View.GONE
            startAppLogic()
        }
    }


    private fun startAppLogic() {
        if (!::binding.isInitialized) {
            binding = ActivityMainBinding.inflate(layoutInflater)
            setContentView(binding.root)
        }

        // Активируем карту и геопозицию
        requestLocationPermissionsAndEnableLocation()

        initSocketConnection()

        Configuration.getInstance().userAgentValue = packageName
        Configuration.getInstance().load(
            applicationContext,
            PreferenceManager.getDefaultSharedPreferences(applicationContext)
        )

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        viewModel.fetchMarkers()

        // Настройка карты
        binding.mapView.setTileSource(TileSourceFactory.MAPNIK)
        binding.mapView.setBuiltInZoomControls(true)
        binding.mapView.setMultiTouchControls(true)
        binding.mapView.controller.setZoom(10.0)
        binding.mapView.controller.setCenter(GeoPoint(58.385627, 97.478556))

        // Инициализация слоя местоположения
        myLocationOverlay = MyLocationNewOverlay(GpsMyLocationProvider(this), binding.mapView)
        binding.mapView.overlays.add(myLocationOverlay)

        // Слушатель кнопки центрирования
        binding.fabCenterLocation.setOnClickListener {
            centerMapOnUserLocation()
        }

        requestLocationPermissionsAndEnableLocation()

        // Подписка на обновление маркеров из ViewModel
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.pointsState.collect { points ->
                    updateMarkers(points)
                }
            }
        }

        // Инициализация сокета
        try {
            Log.d("DEBUG_SOCKET", "Начинаю настройку сокета...")
            val opts = io.socket.client.IO.Options().apply {
                forceNew = true
                reconnection = true
            }

            mSocket = io.socket.client.IO.socket("http://45.12.239.104:5000/", opts)

            mSocket.on(io.socket.client.Socket.EVENT_CONNECT) {
                Log.d("DEBUG_SOCKET", "УРА! Соединение установлено!")
            }

            mSocket.on("points_updated") { _ ->
                runOnUiThread {
                    Log.d("DEBUG_SOCKET", "Пришло обновление из базы! Перезагружаю маркера...")
                    viewModel.fetchMarkers()
                    Toast.makeText(this, "Данные синхронизированы", Toast.LENGTH_SHORT).show()
                    binding.mapView.invalidate()
                }
            }

            mSocket.on(io.socket.client.Socket.EVENT_CONNECT_ERROR) { args ->
                val err = args[0] as? Exception
                Log.e("DEBUG_SOCKET", "ОШИБКА СОЕДИНЕНИЯ: ${err?.message}")
            }

            Log.d("DEBUG_SOCKET", "Пытаюсь подключиться к сокету...")
            mSocket.connect()

        } catch (e: Exception) {
            Log.e("DEBUG_SOCKET", "Ошибка при инициализации сокета: ${e.message}")
        }
        requestLocationPermissionsAndEnableLocation()
        initSocketConnection()
    }

    private fun initSocketConnection() {
        try {
            Log.d("DEBUG_SOCKET", "Начинаю настройку сокета...")

            // Добавляем передачу токена авторизации в опции сокета, если необходимо
            val opts = io.socket.client.IO.Options().apply {
                forceNew = true
                reconnection = true
            }

            mSocket = io.socket.client.IO.socket("http://45.12.239", opts)

            mSocket.on(io.socket.client.Socket.EVENT_CONNECT) {
                Log.d("DEBUG_SOCKET", "УРА! Соединение установлено!")
            }

            mSocket.on("points_updated") { _ ->
                runOnUiThread {
                    Log.d("DEBUG_SOCKET", "Пришло обновление из базы! Перезагружаю маркера...")
                    viewModel.fetchMarkers()
                    Toast.makeText(this, "Данные синхронизированы", Toast.LENGTH_SHORT).show()
                    binding.mapView.invalidate()
                }
            }


            mSocket.on(io.socket.client.Socket.EVENT_CONNECT_ERROR) { args ->
                val err = args[0] as? Exception
                Log.e("DEBUG_SOCKET", "ОШИБКА СОЕДИНЕНИЯ: ${err?.message}")
            }

            Log.d("DEBUG_SOCKET", "Пытаюсь подключиться к сокету...")
            mSocket.connect()

        } catch (e: Exception) {
            Log.e("DEBUG_SOCKET", "Ошибка при инициализации сокета: ${e.message}")
        }
    }


    // Не забудьте заменить строку Client ID на вашу настоящую из консоли Google!
    private val GOOGLE_WEB_CLIENT_ID = "809746051174-g8m1do7j435477g52hear2nkdj4tdd0r.apps.googleusercontent.com"

    fun signInWithGoogle() {
        val credentialManager = androidx.credentials.CredentialManager.create(this)

        val googleIdOption = com.google.android.libraries.identity.googleid.GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(false)
            .setServerClientId(GOOGLE_WEB_CLIENT_ID)
            .setAutoSelectEnabled(true)
            .build()

        val request = androidx.credentials.GetCredentialRequest.Builder()
            .addCredentialOption(googleIdOption)
            .build()

        lifecycleScope.launch {
            try {
                // 1. Показываем системное окно выбора Google-аккаунта
                val result = credentialManager.getCredential(this@MainActivity, request)
                val credential = result.credential

                if (credential is com.google.android.libraries.identity.googleid.GoogleIdTokenCredential) {
                    val idToken = credential.idToken

                    // 1. Делаем запрос к серверу
                    // 1. Делаем запрос к серверу
                    val apiService = RetrofitClient.getApiService(this@MainActivity)
                    val authRequest = AuthRequest(idToken) // Используем новый чистый класс

                    val response = apiService.authWithGoogle(authRequest)

                    // 2. ВОТ ЗДЕСЬ ПРОВЕРЯЕМ ОТВЕТ И ДОСТАЕМ ТОКЕН
                    if (response.isSuccessful && response.body() != null) {
                        val serverJwtToken = response.body()!!.token


                        tokenManager.saveToken(serverJwtToken)

                        btnGoogleSignIn.visibility = android.view.View.GONE
                        startAppLogic()

                        android.widget.Toast.makeText(this@MainActivity, "Вход выполнен успешно!", android.widget.Toast.LENGTH_SHORT).show()
                    } else {
                        android.widget.Toast.makeText(this@MainActivity, "Ошибка сервера", android.widget.Toast.LENGTH_SHORT).show()
                    }
                }

            } catch (e: Exception) {
                android.util.Log.e("AUTH_ERROR", "Ошибка: ${e.message}")
                android.widget.Toast.makeText(this@MainActivity, "Вход отменен или произошла ошибка", android.widget.Toast.LENGTH_SHORT).show()
            }
        }
    }



    private fun updateMarkers(points: List<MapPoint>) {
        // Получаем текущие кэшированные иконки
        val iconGreen = getColoredTrashIcon(0)
        val iconCyan = getColoredTrashIcon(40)
        val iconYellow = getColoredTrashIcon(75)
        val iconRed = getColoredTrashIcon(95)

        fun getCachedIcon(percent: Int) = when {
            percent == 0 -> iconGreen
            percent < 50 -> iconCyan
            percent < 90 -> iconYellow
            else -> iconRed
        }

        // Если папка с оверлеями пустая (первый запуск), создаем её
        var folderOverlay = binding.mapView.overlays.find { it is FolderOverlay } as? FolderOverlay
        if (folderOverlay == null) {
            folderOverlay = FolderOverlay()
            binding.mapView.overlays.add(folderOverlay)
        }

        points.forEach { point ->
            val percent = if (point.totalCapacity > 0) {
                (point.fuelCount.toDouble() / point.totalCapacity * 100).toInt()
            } else 0

            // Проверяем, существует ли уже маркер для этого бака на карте
            val existingMarker = markersCache[point.id]

            if (existingMarker != null) {
                // МГНОВЕННОЕ ОБНОВЛЕНИЕ: Если маркер есть, просто меняем ему иконку на новую серверную
                existingMarker.icon = getCachedIcon(percent)
            } else {
                // Если маркера еще нет, создаем его с нуля
                val marker = Marker(binding.mapView).apply {
                    position = GeoPoint(point.lat, point.lng)
                    icon = getCachedIcon(percent)
                    setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_BOTTOM)

                    infoWindow = object : MarkerInfoWindow(R.layout.marker_window, binding.mapView) {
                        override fun onOpen(item: Any?) {
                            val currentMarker = item as? org.osmdroid.views.overlay.Marker ?: return
                            val currentPointId = markersCache.filterValues { it == currentMarker }.keys.firstOrNull() ?: point.id
                            val currentServerPoint = viewModel.pointsState.value.find { it.id == currentPointId } ?: point

                            val title = mView.findViewById<TextView>(R.id.bubble_title)
                            val description = mView.findViewById<TextView>(R.id.bubble_description)
                            val btnSave = mView.findViewById<Button>(R.id.btn_tank_full)
                            val seekBar = mView.findViewById<SeekBar>(R.id.tank_seekbar)

                            title.text = "Площадка №${currentServerPoint.id}"
                            seekBar.max = currentServerPoint.totalCapacity

                            // Вспомогательная функция для быстрого определения красивого цвета
                            fun getPercentColor(percent: Int): Int = when {
                                percent == 0 -> Color.parseColor("#4CAF50") // Приятный зеленый
                                percent < 50 -> Color.parseColor("#00BCD4") // Голубой/Циан
                                percent < 90 -> Color.parseColor("#FFC107") // Предупреждающий желтый
                                else -> Color.parseColor("#F44336")         // Критический красный
                            }

                            // 1. ПОДПИСКА НА СЕРВЕР (Цвет меняется сам, если данные пришли из сети)
                            val job = lifecycleScope.launch {
                                viewModel.pointsState.collect { updatedPoints ->
                                    val serverPoint = updatedPoints.find { it.id == currentServerPoint.id }
                                    serverPoint?.let { refreshed ->
                                        if (!seekBar.isPressed) {
                                            seekBar.progress = refreshed.fuelCount
                                            description.text = "Заполнено: ${refreshed.fuelCount} из ${refreshed.totalCapacity}"

                                            // Вычисляем процент и красим текст
                                            val serverPercent = if (refreshed.totalCapacity > 0) (refreshed.fuelCount * 100 / refreshed.totalCapacity) else 0
                                            description.setTextColor(getPercentColor(serverPercent))
                                        }
                                    }
                                }
                            }

                            // 2. ДВИЖЕНИЕ ПАЛЬЦЕМ (Цвет меняется плавно прямо под пальцем водителя)
                            seekBar.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                                override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                                    if (fromUser) {
                                        description.text = "Заполнено: $progress из ${currentServerPoint.totalCapacity}"

                                        // Вычисляем текущий процент под пальцем и мгновенно меняем цвет текста
                                        val livePercent = if (currentServerPoint.totalCapacity > 0) (progress * 100 / currentServerPoint.totalCapacity) else 0
                                        description.setTextColor(getPercentColor(livePercent))
                                    }
                                }
                                override fun onStartTrackingTouch(sb: SeekBar?) {}
                                override fun onStopTrackingTouch(sb: SeekBar?) {}
                            })

                            btnSave.text = "Сохранить"
                            btnSave.setOnClickListener {
                                val userLocation = myLocationOverlay.myLocation

                                if (userLocation != null && myLocationOverlay.isMyLocationEnabled) {
                                    val results = FloatArray(1)
                                    android.location.Location.distanceBetween(
                                        userLocation.latitude,
                                        userLocation.longitude,
                                        currentMarker.position.latitude,
                                        currentMarker.position.longitude,
                                        results
                                    )
                                    val distanceInMeters = results[0]

                                    if (distanceInMeters <= 100.0f) {
                                        updateFuelStatus(currentServerPoint.id, seekBar.progress, userLocation.latitude, userLocation.longitude)
                                        job.cancel()
                                        close()
                                    }
                                    else {
                                        val distanceToGo = (distanceInMeters - 100.0f).toInt()
                                        Toast.makeText(
                                            this@MainActivity,
                                            "Вы слишком далеко! До бака №${currentServerPoint.id} осталось пройти $distanceToGo м.",
                                            Toast.LENGTH_LONG
                                        ).show()
                                    }
                                } else {
                                    Toast.makeText(this@MainActivity, "GPS ещё не определил ваши координаты!", Toast.LENGTH_SHORT).show()
                                }
                            }
                        }

                    }
                }

                // Сохраняем маркер в кэш и добавляем на карту
                markersCache[point.id] = marker
                folderOverlay.add(marker)
            }
        }

        // Перерисовываем карту, чтобы применились новые цвета иконок
        binding.mapView.invalidate()
    }




    private fun getColoredTrashIcon(percent: Int): BitmapDrawable {
        val originalIcon = ContextCompat.getDrawable(this, R.drawable.ic_trash_bin)
        val sizeInPx = (40 * resources.displayMetrics.density).toInt()
        val bitmap = Bitmap.createBitmap(sizeInPx, sizeInPx, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)

        val color = when {
            percent == 0 -> Color.GREEN
            percent < 50 -> Color.CYAN
            percent < 90 -> Color.YELLOW
            else -> Color.RED
        }

        originalIcon?.let { icon ->
            icon.setBounds(0, 0, canvas.width, canvas.height)
            icon.setTint(color)
            icon.draw(canvas)
        }

        return BitmapDrawable(resources, bitmap)
    }



    // --- Логика запроса разрешений и включения местоположения ---

    private fun updateFuelStatus(id: Int, fullValue: Int, lat: Double, lng: Double) {
        lifecycleScope.launch(Dispatchers.IO) {
            try {
                val request = UpdateFuelRequest(
                    id = id,
                    fuel_count = fullValue,
                    user_lat = lat,
                    user_lon = lng
                )
                val response = RetrofitClient.getApiService(this@MainActivity).updateFuelStatus(request)


                withContext(Dispatchers.Main) {
                    if (response.isSuccessful) {
                        Toast.makeText(this@MainActivity, "Статус обновлен!", Toast.LENGTH_SHORT).show()
                        viewModel.fetchMarkers()
                    } else {
                        val errorBody = response.errorBody()?.string() ?: "Нет описания"
                        Log.e("SERVER_ERROR", "Код: ${response.code()}, Текст: $errorBody")
                        Toast.makeText(this@MainActivity, "Сервер вернул ошибку: ${response.code()}", Toast.LENGTH_LONG).show()
                    }
                }
            } catch (e: Exception) {
                withContext(Dispatchers.Main) {
                    Toast.makeText(this@MainActivity, "Ошибка сети: ${e.message}", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        // Проверяем: если binding уже создан, то обновляем карту
        if (::binding.isInitialized) {
            binding.mapView.onResume()
        }
    }

    override fun onPause() {
        super.onPause()
        // Проверяем: если binding создан, то ставим карту на паузу
        if (::binding.isInitialized) {
            binding.mapView.onPause()
        }
    }


    override fun onDestroy() {
        super.onDestroy()
        if (::mSocket.isInitialized) {
            mSocket.disconnect()
            mSocket.off("points_updated")
        }
    }

    private fun centerMapOnUserLocation() {
        val location = myLocationOverlay.myLocation
        if (location != null) {
            binding.mapView.controller.animateTo(location)
        } else {
            Toast.makeText(this, "Местоположение еще не определено", Toast.LENGTH_SHORT).show()
        }
    }

    private fun requestLocationPermissionsAndEnableLocation() {
        if (ContextCompat.checkSelfPermission(this, android.Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(
                this,
                arrayOf(android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.ACCESS_COARSE_LOCATION),
                LOCATION_PERMISSION_REQUEST_CODE
            )
        } else {
            enableLocation()
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == LOCATION_PERMISSION_REQUEST_CODE) {
            if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                enableLocation()
            } else {
                Toast.makeText(this, "Для определения местоположения нужно разрешение", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun enableLocation() {
        // Буква L теперь заглавная: myLocationOverlay
        if (!::myLocationOverlay.isInitialized) {

            myLocationOverlay = org.osmdroid.views.overlay.mylocation.MyLocationNewOverlay(
                org.osmdroid.views.overlay.mylocation.GpsMyLocationProvider(this),
                binding.mapView
            )

            myLocationOverlay.enableMyLocation()
            myLocationOverlay.enableFollowLocation()
            binding.mapView.overlays.add(myLocationOverlay)
        } else {
            myLocationOverlay.enableMyLocation()
            myLocationOverlay.enableFollowLocation()
        }
    }


} // <--- Самая последняя скобка, закрывающая класс MainActivity

