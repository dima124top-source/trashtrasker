package com.example.trashtrasker

import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.BitmapDrawable
import android.location.Location
import android.preference.PreferenceManager
import android.util.Log
import android.widget.Button
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.example.trashtrasker.api.RetrofitClient
import com.example.trashtrasker.api.UpdateFuelRequest
import com.example.trashtrasker.databinding.ActivityMainBinding
import com.example.trashtrasker.models.MapPoint
import com.example.trashtrasker.viewmodel.MapViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.osmdroid.config.Configuration
import org.osmdroid.tileprovider.tilesource.TileSourceFactory
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.overlay.FolderOverlay
import org.osmdroid.views.overlay.Marker
import org.osmdroid.views.overlay.infowindow.MarkerInfoWindow
import org.osmdroid.views.overlay.mylocation.GpsMyLocationProvider
import org.osmdroid.views.overlay.mylocation.MyLocationNewOverlay

class MapManager(
    private val activity: AppCompatActivity,
    private val binding: ActivityMainBinding,
    private val viewModel: MapViewModel
) : DefaultLifecycleObserver {

    private lateinit var myLocationOverlay: MyLocationNewOverlay
    private val markersCache = HashMap<Int, Marker>()
    private val LOCATION_PERMISSION_REQUEST_CODE = 1

    override fun onCreate(owner: LifecycleOwner) {
        // Инициализация конфигурации osmdroid

        val configuration = Configuration.getInstance()
        configuration.load(
            activity.applicationContext,
            PreferenceManager.getDefaultSharedPreferences(activity.applicationContext)
        )
        configuration.userAgentValue = "${activity.packageName}/1.0 (contact.d.aigishov@yandex.ru)"
        configuration.setDebugMapTileDownloader(BuildConfig.DEBUG)

        setupMap()
        requestLocationPermissionsAndEnableLocation()
        subscribeToViewModel()

        // Кнопка центрирования на пользователе
        binding.fabCenterLocation.setOnClickListener {
            centerMapOnUserLocation()
        }
    }

    private fun setupMap() {
        binding.mapView.setTileSource(TileSourceFactory.MAPNIK)
        binding.mapView.setBuiltInZoomControls(true)
        binding.mapView.setMultiTouchControls(true)
        binding.mapView.controller.setZoom(10.0)
        binding.mapView.controller.setCenter(GeoPoint(58.385627, 97.478556))

        myLocationOverlay = MyLocationNewOverlay(GpsMyLocationProvider(activity), binding.mapView)
        binding.mapView.overlays.add(myLocationOverlay)
    }

    fun refreshData() {
        viewModel.fetchMarkers()
    }

    private fun subscribeToViewModel() {
        activity.lifecycleScope.launch {
            activity.repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.pointsState.collect { points ->
                    updateMarkers(points)
                }
            }
        }
    }

    private fun updateMarkers(points: List<MapPoint>) {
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

        var folderOverlay = binding.mapView.overlays.find { it is FolderOverlay } as? FolderOverlay
        if (folderOverlay == null) {
            folderOverlay = FolderOverlay()
            binding.mapView.overlays.add(folderOverlay)
        }

        points.forEach { point ->
            val percent = if (point.totalCapacity > 0) {
                (point.fuelCount.toDouble() / point.totalCapacity * 100).toInt()
            } else 0

            val existingMarker = markersCache[point.id]
            if (existingMarker != null) {
                // Если маркер уже есть, плавно меняем иконку
                existingMarker.icon = getCachedIcon(percent)
            } else {
                // Если маркера нет, создаем новый
                val marker = Marker(binding.mapView).apply {
                    position = GeoPoint(point.lat, point.lng)
                    icon = getCachedIcon(percent)
                    setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_BOTTOM)
                    infoWindow = createInfoWindow(this, point)
                }
                markersCache[point.id] = marker
                folderOverlay.add(marker)
            }
        }
        binding.mapView.invalidate()
    }

    private fun createInfoWindow(currentMarker: Marker, point: MapPoint): MarkerInfoWindow {
        return object : MarkerInfoWindow(R.layout.marker_window, binding.mapView) {
            override fun onOpen(item: Any?) {
                val currentPointId =
                    markersCache.filterValues { it == currentMarker }.keys.firstOrNull() ?: point.id
                val currentServerPoint =
                    viewModel.pointsState.value.find { it.id == currentPointId } ?: point

                val title = mView.findViewById<TextView>(R.id.bubble_title)
                val description = mView.findViewById<TextView>(R.id.bubble_description)
                val btnSave = mView.findViewById<Button>(R.id.btn_tank_full)
                val seekBar = mView.findViewById<SeekBar>(R.id.tank_seekbar)

                title.text = "Площадка №${currentServerPoint.id}"
                seekBar.max = currentServerPoint.totalCapacity

                fun getPercentColor(pct: Int): Int = when {
                    pct == 0 -> Color.parseColor("#4CAF50")
                    pct < 50 -> Color.parseColor("#00BCD4")
                    pct < 90 -> Color.parseColor("#FFC107")
                    else -> Color.parseColor("#F44336")
                }

                // Слушаем обновления от сервера, пока открыто окошко
                val job = activity.lifecycleScope.launch {
                    viewModel.pointsState.collect { updatedPoints ->
                        val serverPoint = updatedPoints.find { it.id == currentServerPoint.id }
                        serverPoint?.let { refreshed ->
                            if (!seekBar.isPressed) {
                                seekBar.progress = refreshed.fuelCount
                                description.text =
                                    "Заполнено: ${refreshed.fuelCount} из ${refreshed.totalCapacity}"
                                val serverPercent =
                                    if (refreshed.totalCapacity > 0) (refreshed.fuelCount * 100 / refreshed.totalCapacity) else 0
                                description.setTextColor(getPercentColor(serverPercent))
                            }
                        }
                    }
                }

                // Изменение цвета в реальном времени при перетаскивании ползунка
                seekBar.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                        if (fromUser) {
                            description.text =
                                "Заполнено: $progress из ${currentServerPoint.totalCapacity}"
                            val livePercent =
                                if (currentServerPoint.totalCapacity > 0) (progress * 100 / currentServerPoint.totalCapacity) else 0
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
                        Location.distanceBetween(
                            userLocation.latitude,
                            userLocation.longitude,
                            currentMarker.position.latitude,
                            currentMarker.position.longitude,
                            results
                        )
                        val distanceInMeters =
                            results[0] // Исправлено получение элемента из массива

                        if (distanceInMeters <= 100.0f) {
                            updateFuelStatus(
                                currentServerPoint.id,
                                seekBar.progress,
                                userLocation.latitude,
                                userLocation.longitude
                            )
                            job.cancel()
                            close()
                        } else {
                            val distanceToGo = (distanceInMeters - 100.0f).toInt()
                            Toast.makeText(
                                activity,
                                "Вы слишком далеко! Осталось $distanceToGo м.",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                    } else {
                        Toast.makeText(
                            activity,
                            "GPS координаты не определены!",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            }
        }
    }

    private fun updateFuelStatus(id: Int, fullValue: Int, lat: Double, lng: Double) {
        activity.lifecycleScope.launch(Dispatchers.IO) {
            try {
                val request = UpdateFuelRequest(
                    id = id,
                    fuel_count = fullValue,
                    user_lat = lat,
                    user_lon = lng
                )
                val response = RetrofitClient.getApiService(activity).updateFuelStatus(request)
                withContext(Dispatchers.Main) {
                    if (response.isSuccessful) {
                        Toast.makeText(activity, "Статус обновлен!", Toast.LENGTH_SHORT).show()
                        viewModel.fetchMarkers()
                    } else {
                        val errorBody = response.errorBody()?.string() ?: "Нет описания"
                        Log.e("SERVER_ERROR", "Код: ${response.code()}, Текст: $errorBody")
                        Toast.makeText(
                            activity,
                            "Сервер вернул ошибку: ${response.code()}",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            } catch (e: Exception) {
                withContext(Dispatchers.Main) {
                    Toast.makeText(activity, "Ошибка сети: ${e.message}", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }
    private fun getColoredTrashIcon(percent: Int): BitmapDrawable {
        val originalIcon = ContextCompat.getDrawable(activity, R.drawable.ic_trash_bin)
        val sizeInPx = (40 * activity.resources.displayMetrics.density).toInt()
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
        return BitmapDrawable(activity.resources, bitmap)
    }

    private fun centerMapOnUserLocation() {
        val location = myLocationOverlay.myLocation
        if (location != null) {
            binding.mapView.controller.animateTo(location)
        } else {
            Toast.makeText(activity, "Местоположение еще не определено", Toast.LENGTH_SHORT).show()
        }
    }

    fun requestLocationPermissionsAndEnableLocation() {
        if (ContextCompat.checkSelfPermission(activity, android.Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(
                activity,
                arrayOf(android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.ACCESS_COARSE_LOCATION),
                LOCATION_PERMISSION_REQUEST_CODE
            )
        } else {
            enableLocation()
        }
    }

    fun enableLocation() {
        if (::myLocationOverlay.isInitialized) {
            myLocationOverlay.enableMyLocation()
            myLocationOverlay.enableFollowLocation()
        }
    }

    override fun onResume(owner: LifecycleOwner) { binding.mapView.onResume() }
    override fun onPause(owner: LifecycleOwner) { binding.mapView.onPause() }
}

