package com.example.trashtrasker

import android.content.pm.PackageManager
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.Point
import android.location.Location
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
import kotlinx.coroutines.launch
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.location.LocationComponentActivationOptions
import org.maplibre.android.location.modes.CameraMode
import org.maplibre.android.maps.MapLibreMap

class MapManager(
    private val activity: AppCompatActivity,
    private val binding: ActivityMainBinding,
    private val viewModel: MapViewModel,
    private val firstLaunch: Boolean
) : DefaultLifecycleObserver {
    private var map: MapLibreMap? = null
    private var dialog: android.app.Dialog? = null
    private val pages = TrackerPages(activity, binding, { redraw() }) { feature ->
        val p = feature.geometry() as Point
        map?.animateCamera(CameraUpdateFactory.newLatLngZoom(LatLng(p.latitude(),p.longitude()),16.0))
        if (feature.hasProperty("osm")) showOsmSite(feature)
        else showPoint(feature.getNumberProperty("site").toInt())
    }
    private fun redraw(): Unit = binding.pins.update(pages.filtered().filter { pages.visible(it) })
    override fun onCreate(owner: LifecycleOwner) {
        pages.setup()
        activity.lifecycleScope.launch {
            owner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (true) {
                    kotlinx.coroutines.delay(60000)
                    viewModel.fetchMarkers()
                }
            }
        }
        binding.mapView.addOnDidFailLoadingMapListener { error ->
            Log.e("TrashMap", error)
            message("Не удалось загрузить карту")
        }
        binding.mapView.getMapAsync { controller ->
            if (firstLaunch) {
                controller.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(58.381, 97.440), 11.5))
            }
            controller.setStyle("https://tiles.openfreemap.org/styles/liberty") {
                if (activity.isDestroyed) return@setStyle
                map = controller
                binding.pins.controller = controller
                controller.addOnCameraMoveListener { binding.pins.postInvalidateOnAnimation() }
                controller.addOnCameraIdleListener { binding.pins.invalidate() }
                controller.addOnMapLongClickListener { position ->
                    dialog?.dismiss()
                    dialog = editor.open(position.latitude, position.longitude)
                    true
                }
                controller.addOnMapClickListener { position ->
                    val screen = controller.projection.toScreenLocation(position)
                    val hit = binding.pins.hit(screen)
                    if (hit != null) {
                        if (hit.hasProperty("osm")) showOsmSite(hit)
                        else showPoint(hit.getNumberProperty("site").toInt())
                    }
                    hit != null
                }
                updateMarkers(viewModel.pointsState.value)
                enableLocation()
            }
        }
        if (!hasLocation()) requestLocation()
        binding.fabCenterLocation.setOnClickListener {
            val location = map?.locationComponent
            when {
                !hasLocation() -> requestLocation()
                !locationEnabled() -> activity.startActivity(android.content.Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS))
                location == null || !location.isLocationComponentActivated -> message("Карта загружается")
                else -> location.setCameraMode(CameraMode.TRACKING, 750L, 15.0, null, null, null)
            }
        }
        activity.lifecycleScope.launch {
            activity.repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.pointsState.collect { updateMarkers(it) }
            }
        }
    }

    private fun message(text: String) = Toast.makeText(activity, text, Toast.LENGTH_SHORT).show()

    private fun locationEnabled() = androidx.core.location.LocationManagerCompat.isLocationEnabled(
        activity.getSystemService(android.location.LocationManager::class.java)
    )

    private fun freshLocation(): Location? {
        if (!hasLocation() || !locationEnabled()) return null
        val component = map?.locationComponent ?: return null
        if (!component.isLocationComponentActivated || !component.isLocationComponentEnabled) return null
        return component.lastKnownLocation?.takeIf {
            val age = android.os.SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos
            it.hasAccuracy() && usableFix(age, it.accuracy)
        }
    }

    private fun locationHint() = when {
        !hasLocation() -> "Разрешите доступ к геопозиции"
        !locationEnabled() -> "Включите геолокацию на устройстве"
        ContextCompat.checkSelfPermission(activity, android.Manifest.permission.ACCESS_FINE_LOCATION)
            != PackageManager.PERMISSION_GRANTED -> "Разрешите точную геопозицию в настройках приложения"
        else -> "Ждём свежие координаты с точностью до 50 м"
    }

    private fun hasLocation() = listOf(android.Manifest.permission.ACCESS_FINE_LOCATION,
        android.Manifest.permission.ACCESS_COARSE_LOCATION).any {
        ContextCompat.checkSelfPermission(activity, it) == PackageManager.PERMISSION_GRANTED
    }

    private fun requestLocation() = ActivityCompat.requestPermissions(activity,
        arrayOf(android.Manifest.permission.ACCESS_FINE_LOCATION,
            android.Manifest.permission.ACCESS_COARSE_LOCATION), 1)

    @android.annotation.SuppressLint("MissingPermission")
    fun enableLocation() {
        val controller = map ?: return
        val style = controller.style ?: return
        if (!hasLocation()) return
        val component = controller.locationComponent
        if (!component.isLocationComponentActivated) {
            component.activateLocationComponent(
                LocationComponentActivationOptions.builder(activity, style).build()
            )
        }
        component.isLocationComponentEnabled = true
    }

    fun refreshData() = viewModel.fetchMarkers()

    private val editor by lazy { SiteEditor(activity) { viewModel.fetchMarkers() } }

    private val osmSites by lazy {
        activity.assets.open("boguchany.geojson").bufferedReader().use {
            FeatureCollection.fromJson(it.readText()).features().orEmpty()
        }
    }

    private fun showOsmSite(feature: Feature) {
        dialog?.dismiss()
        val id = feature.getStringProperty("osm")
        val date = feature.getStringProperty("updated")
        val point = feature.geometry() as Point
        dialog = androidx.appcompat.app.AlertDialog.Builder(activity)
            .setTitle("Богучаны · площадка ТКО")
            .setMessage("Не проверено на месте.\nКоличество баков и заполненность неизвестны.\n\n" +
                "${point.latitude()}, ${point.longitude()}\nOpenStreetMap · правка от $date")
            .setPositiveButton("Проверить") { _, _ ->
                dialog = editor.open(point.latitude(), point.longitude(), osm = true)
            }
            .setNegativeButton("Закрыть", null)
            .setNeutralButton("Источник") { _, _ ->
                val url = android.net.Uri.parse("https://www.openstreetmap.org/node/$id")
                val intent = android.content.Intent(android.content.Intent.ACTION_VIEW, url)
                try { activity.startActivity(intent) }
                catch (_: android.content.ActivityNotFoundException) { message(url.toString()) }
            }.show()
    }

    private fun MapPoint.statusLabel() = when (confidence) {
        "unknown" -> "Заполненность неизвестна"
        "collected" -> "Полный вывоз подтверждён"
        "high" -> "Подтверждено жителями"
        "pending" -> "Требуется подтверждение"
        "conflict" -> "Отметки расходятся"
        else -> when (dataSource) {
            "legacy" -> "Старые данные"
            "manual" -> "Внесено вручную"
            else -> if (updatedAt > 0) "Данные устарели" else "Нет отметок"
        }
    }

    private fun updateMarkers(points: List<MapPoint>) {
        // MapLibre can round coordinates when reading rendered features.
        val distance = FloatArray(1)
        val candidates = osmSites.filter { feature ->
            val p = feature.geometry() as Point
            points.none { site ->
                Location.distanceBetween(p.latitude(), p.longitude(), site.lat, site.lng, distance)
                distance[0] < 1f
            }
        }
        val features = candidates + points.map { point ->
            Feature.fromGeometry(Point.fromLngLat(point.lng, point.lat)).apply {
                addNumberProperty("site", point.id)
                if (!point.missing && point.fuelCount != null) addStringProperty("confidence", point.confidence ?: "stale")
                addStringProperty("detail", if (point.missing) "Площадка отсутствует"
                    else if (point.fuelCount == null) "${point.statusLabel()} · Баков: ${point.totalCapacity}"
                    else "Полных: ${point.fuelCount} из ${point.totalCapacity} · ${point.statusLabel()}")
                addStringProperty("icon", "bin-${if (point.missing) -2 else point.fuelCount?.let { percent(it, point.totalCapacity) } ?: -1}")
            }
        }
        pages.update(features)
        redraw()
    }
    private fun showPoint(id: Int) {
        dialog?.dismiss()
        val current = viewModel.pointsState.value.find { it.id == id } ?: return
        if (current.missing) {
            dialog = editor.open(current.lat, current.lng, current)
            return
        }
        val view = activity.layoutInflater.inflate(R.layout.marker_window, null)
        view.findViewById<Button>(R.id.edit_site).setOnClickListener {
            val latest = viewModel.pointsState.value.find { it.id == id } ?: return@setOnClickListener
            dialog?.dismiss()
            dialog = editor.open(latest.lat, latest.lng, latest)
        }
        val popup = com.google.android.material.bottomsheet.BottomSheetDialog(activity)
        popup.setContentView(view)
        popup.behavior.skipCollapsed = true
        popup.behavior.state = com.google.android.material.bottomsheet.BottomSheetBehavior.STATE_EXPANDED
        view.findViewById<TextView>(R.id.address).text = pages.address(current.lat,current.lng)
        val strip = view.findViewById<BinStrip>(R.id.strip)
        val radius = view.findViewById<TextView>(R.id.radius)
        dialog = popup
        val slider = view.findViewById<SeekBar>(R.id.tank_seekbar)
        strip.choose = { slider.progress = it }
        val description = view.findViewById<TextView>(R.id.bubble_description)
        view.findViewById<TextView>(R.id.bubble_title).text = "Площадка №$id"
        val minus = view.findViewById<Button>(R.id.minus)
        val plus = view.findViewById<Button>(R.id.plus)
        val save = view.findViewById<Button>(R.id.btn_tank_full)
        var original = current.fuelCount
        var cycle = current.cycleId
        var selected = original != null
        var saving = false
        var own = current.ownCount
        fun render(count: Int) {
            strip.update(count,slider.max)
            description.text = if (selected) "$count из ${slider.max}" else "Неизвестно · Баков: ${slider.max}"
            strip.visibility = if (selected) android.view.View.VISIBLE else android.view.View.INVISIBLE
            minus.isEnabled = count > 0
            plus.isEnabled = count < slider.max
            save.isEnabled = selected && !saving && count != own
            save.text = if (saving) "Сохраняем…" else if (!selected) "Выберите количество" else if (original == null) "Сохранить · $count" else if (count == own) "Вы уже отметили" else if (count == original) "Подтвердить · $count" else "Сохранить · $original → $count"
        }
        slider.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (fromUser) selected = true
                render(progress)
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })
        fun chooseCount(count: Int) {
            selected = true
            slider.progress = count
            render(slider.progress)
        }
        minus.setOnClickListener { slider.incrementProgressBy(-1) }
        plus.setOnClickListener { chooseCount(slider.progress + 1) }
        view.findViewById<Button>(R.id.empty).setOnClickListener { chooseCount(0) }
        view.findViewById<Button>(R.id.half).setOnClickListener { chooseCount(((slider.max + 1L) / 2).toInt()) }
        view.findViewById<Button>(R.id.full).setOnClickListener { chooseCount(slider.max) }
        save.apply {
            setOnClickListener {
                val point = viewModel.pointsState.value.find { it.id == id } ?: return@setOnClickListener
                val location = freshLocation()
                if (location == null) {
                    when {
                        ContextCompat.checkSelfPermission(activity, android.Manifest.permission.ACCESS_FINE_LOCATION)
                            != PackageManager.PERMISSION_GRANTED -> requestLocation()
                        else -> message(locationHint())
                    }
                    return@setOnClickListener
                }
                val results = FloatArray(1)
                Location.distanceBetween(location.latitude, location.longitude, point.lat, point.lng, results)
                if (results[0] > 100f) {
                    message("Слишком далеко. Осталось ${kotlin.math.ceil(results[0] - 100f).toInt()} м")
                } else {
                    saving = true
                    render(slider.progress)
                    updateFuelStatus(id, slider.progress, location.latitude, location.longitude, original, cycle) { ok ->
                        saving = false
                        if (ok) popup.dismiss() else render(slider.progress)
                    }
                }
            }
        }
        slider.max = 0
        popup.show()
        val job = activity.lifecycleScope.launch {
            viewModel.pointsState.collect { points ->
                val point = points.find { it.id == id }
                if (point != null) {
                    own = point.ownCount
                    val state = point.statusLabel()
                    val age = if (point.updatedAt>0) android.text.format.DateUtils.getRelativeTimeSpanString(
                        point.updatedAt,System.currentTimeMillis(),60000).toString() else ""
                    val support = if (point.support>0) " · За это число: ${point.support}" else ""
                    view.findViewById<TextView>(R.id.address).text =
                        listOfNotNull(pages.address(point.lat,point.lng),state+support,age,
                            point.freshnessPercent?.takeIf { point.dataSource == "resident" && it > 0 }?.let {
                                "Вес последней совпавшей отметки: $it%"
                            },
                            point.lastCollectionAt?.takeIf { point.confidence != "collected" }?.let {
                                "Последний вывоз: " + android.text.format.DateUtils.getRelativeTimeSpanString(
                                    it, System.currentTimeMillis(), 60000)
                            }).filter { it.isNotBlank() }.joinToString("\n")
                    render(slider.progress)
                }
                if (point == null || point.missing) popup.dismiss()
                else if (!saving && (slider.max != point.totalCapacity || point.fuelCount != original || point.cycleId != cycle)) {
                    if (selected && slider.progress != original && slider.max == point.totalCapacity) {
                        message("Данные изменились. Проверьте новое количество")
                    }
                    original = point.fuelCount
                    cycle = point.cycleId
                    selected = original != null
                    slider.max = point.totalCapacity
                    slider.progress = point.fuelCount ?: 0
                    render(slider.progress)
                }
            }
        }
        val distanceJob = activity.lifecycleScope.launch {
            while (popup.isShowing) {
                val loc = freshLocation()
                radius.text = if (loc == null) locationHint() else {
                    val distance = FloatArray(1)
                    Location.distanceBetween(loc.latitude,loc.longitude,current.lat,current.lng,distance)
                    if (distance[0] <= 100f) "Вы в радиусе 100 м"
                    else "До площадки ${distance[0].toInt()} м · Нужен радиус 100 м"
                }
                kotlinx.coroutines.delay(2000)
            }
        }
        popup.setOnDismissListener { job.cancel(); distanceJob.cancel() }
    }

    override fun onStart(owner: LifecycleOwner) = binding.mapView.onStart()
    override fun onResume(owner: LifecycleOwner) {
        binding.mapView.onResume()
        enableLocation()
        refreshData()
    }
    override fun onPause(owner: LifecycleOwner) = binding.mapView.onPause()
    override fun onStop(owner: LifecycleOwner) = binding.mapView.onStop()
    override fun onDestroy(owner: LifecycleOwner) {
        dialog?.dismiss()
        binding.pins.controller = null
        map = null
        binding.mapView.onDestroy()
    }
    private fun updateFuelStatus(id: Int, count: Int, lat: Double, lng: Double,
                                 original: Int?, cycle: Int, done: (Boolean) -> Unit) {
        activity.lifecycleScope.launch {
            try {
                val request = UpdateFuelRequest(id, count, lat, lng, original, cycle)
                val response = RetrofitClient.getApiService(activity).updateFuelStatus(request)
                when {
                    response.isSuccessful -> message("Отметка принята")
                    response.code() == 429 -> message("Слишком много отметок. Подождите минуту")
                    response.code() == 409 -> message("Количество уже изменили. Проверьте данные")
                    response.code() == 403 -> message("Подойдите к площадке на 100 м")
                    else -> message("Ошибка сохранения: ${response.code()}")
                }
                done(response.isSuccessful)
                if (response.isSuccessful || response.code() == 409) viewModel.fetchMarkers()
            } catch (e: java.io.IOException) {
                message("Нет связи с сервером. Попробуйте ещё раз")
                done(false)
            }
        }
    }
}
