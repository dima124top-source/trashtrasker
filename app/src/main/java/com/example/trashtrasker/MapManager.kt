package com.example.trashtrasker

import android.content.pm.PackageManager
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.Point
import android.location.Location
import android.os.SystemClock
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import android.util.Log
import android.view.View
import com.example.trashtrasker.api.SiteIssue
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
import com.example.trashtrasker.api.ReportRequest
import com.example.trashtrasker.api.FullCollection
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
    private val firstLaunch: Boolean,
    private val driver: Boolean
) : DefaultLifecycleObserver {
    private var map: MapLibreMap? = null
    private var dialog: android.app.Dialog? = null
    private val pages = TrackerPages(activity, binding, driver, { redraw() }) { feature ->
        val p = feature.geometry() as Point
        map?.animateCamera(CameraUpdateFactory.newLatLngZoom(LatLng(p.latitude(),p.longitude()),16.0))
        if (feature.hasProperty("osm")) showOsmSite(feature)
        else showPoint(feature.getNumberProperty("site").toInt())
    }
    private fun redraw(): Unit = binding.pins.update(pages.filtered().filter { pages.visible(it) })
    private var localStyle = false
    private var styleLoaded = false
    private var attached = false
    private var styleTimeout: kotlinx.coroutines.Job? = null

    private fun loadStyle(local: Boolean) {
        val controller = map ?: return
        localStyle = local
        styleLoaded = false
        styleTimeout?.cancel()
        if (!local) styleTimeout = activity.lifecycleScope.launch {
            kotlinx.coroutines.delay(8000)
            if (!styleLoaded && !localStyle) loadStyle(true)
        }
        val uri = if (local) "asset://town-style.json" else "https://tiles.openfreemap.org/styles/liberty"
        controller.setStyle(uri) {
            if (activity.isDestroyed || localStyle != local) return@setStyle
            styleLoaded = true
            styleTimeout?.cancel()
            if (!attached) {
                attached = true
                binding.pins.controller = controller
                controller.addOnCameraMoveListener { binding.pins.postInvalidateOnAnimation() }
                controller.addOnCameraIdleListener { binding.pins.invalidate() }
                if (!driver) controller.addOnMapLongClickListener { position ->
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
            }
            updateMarkers(viewModel.pointsState.value)
            enableLocation()
        }
    }

    private fun showSync(status: com.example.trashtrasker.viewmodel.MapSync) {
        val stamp = if (status.lastSuccess == 0L) "Нет сохранённых данных" else {
            val pattern = if (android.text.format.DateUtils.isToday(status.lastSuccess)) "HH:mm" else "dd.MM HH:mm"
            "Обновлено " + android.text.format.DateFormat.format(pattern,status.lastSuccess)
        }
        val label = when {
            status.online -> "На связи"
            status.loading && status.lastSuccess == 0L -> "Подключаемся…"
            else -> "Нет связи"
        }
        val warning = !status.online && label == "Нет связи"
        binding.syncStatus.apply {
            visibility = View.VISIBLE
            text = if (status.loading && status.lastSuccess==0L) label else "$label · $stamp"
            contentDescription = "$text. Нажмите, чтобы обновить"
            setTextColor(if (warning) 0xff923c13.toInt() else 0xff075940.toInt())
            background = android.graphics.drawable.GradientDrawable().apply {
                cornerRadius = 16f * resources.displayMetrics.density
                setColor(if (warning) 0xfffff1df.toInt() else 0xfff7fffb.toInt())
            }
        }
    }

    override fun onCreate(owner: LifecycleOwner) {
        pages.setup()
        binding.syncStatus.setOnClickListener {
            viewModel.fetchMarkers()
            if (localStyle) loadStyle(false)
        }
        activity.lifecycleScope.launch {
            owner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch {
                    var offline = false
                    viewModel.sync.collect { state ->
                        showSync(state)
                        if (state.online && offline && localStyle) loadStyle(false)
                        offline = !state.online
                    }
                }
                while (true) {
                    kotlinx.coroutines.delay(15000)
                    viewModel.tick()
                }
            }
        }
        binding.mapView.addOnDidFailLoadingMapListener {
            binding.mapView.post {
                if (map != null && !styleLoaded && !localStyle) loadStyle(true)
            }
        }
        binding.mapView.getMapAsync { controller ->
            if (activity.isDestroyed) return@getMapAsync
            map = controller
            if (firstLaunch) {
                controller.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(58.381, 97.440), 11.5))
            }
            val state = viewModel.sync.value
            loadStyle(!state.online && state.lastSuccess > 0)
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

    private fun preciseAllowed() = ContextCompat.checkSelfPermission(activity,
        android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    private fun Location.ageNs() = SystemClock.elapsedRealtimeNanos() - elapsedRealtimeNanos

    private fun Location.usable() = hasAccuracy() && usableFix(ageNs(), accuracy)

    // MapLibre supplies continuous updates. Ask Android for a new fix as well
    // when the card opens without a usable position, even if the map is loading.
    @android.annotation.SuppressLint("MissingPermission")
    private fun requestFix(token: CancellationTokenSource, received: (Location) -> Unit) {
        val request = CurrentLocationRequest.Builder()
            .setPriority(Priority.PRIORITY_HIGH_ACCURACY)
            .setMaxUpdateAgeMillis(0)
            .setDurationMillis(LOCATION_WAIT_MS)
            .build()
        try {
            LocationServices.getFusedLocationProviderClient(activity)
                .getCurrentLocation(request, token.token)
                .addOnSuccessListener { fix ->
                    if (fix != null && !token.token.isCancellationRequested) received(fix)
                }
                .addOnFailureListener { Log.w("TrashMap", "Location request unavailable") }
        } catch (_: SecurityException) {
            // Permission can be revoked between checking it and starting the request.
        }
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

    private val editor by lazy { SiteEditor(activity, viewModel::fetchMarkers) }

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
        "partial" -> "Частичный вывоз"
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
        val candidates = if (driver) emptyList() else osmSites.filter { feature ->
            val p = feature.geometry() as Point
            points.none { site ->
                Location.distanceBetween(p.latitude(), p.longitude(), site.lat, site.lng, distance)
                distance[0] < 1f
            }
        }
        val features = candidates + points.filterNot { driver && it.missing }.map { point ->
            Feature.fromGeometry(Point.fromLngLat(point.lng, point.lat)).apply {
                addNumberProperty("site", point.id)
                if (driver) addStringProperty("dispatch", point.dispatch ?: "")
                if (!point.missing) addStringProperty("confidence", point.confidence ?: "stale")
                addStringProperty("detail", if (point.missing) "Площадка отсутствует"
                    else if (point.fullCount == null) "${point.statusLabel()} · Баков: ${point.totalCapacity}"
                    else "Полных: ${point.fullCount} из ${point.totalCapacity} · ${point.statusLabel()}")
                addStringProperty("icon", "bin-${point.markerValue()}")
            }
        }
        pages.update(features)
        redraw()
    }
    private fun reportProblem(id: Int, button: Button) {
        val reasons = linkedMapOf("damage" to "Повреждены баки", "overflow" to "Мусор вокруг площадки",
            "access" to "Нет подъезда", "position" to "Неверное место на карте",
            "capacity" to "Неверное количество баков", "missing" to "Площадка отсутствует")
        androidx.appcompat.app.AlertDialog.Builder(activity)
            .setTitle("Проблема на площадке №$id")
            .setSingleChoiceItems(reasons.values.toTypedArray(), -1) { dialog,_ ->
                (dialog as androidx.appcompat.app.AlertDialog).getButton(-1).isEnabled=true
            }
            .setNegativeButton("Отмена",null)
            .setPositiveButton("Отправить") { dialog,_ ->
                val index=(dialog as androidx.appcompat.app.AlertDialog).listView.checkedItemPosition
                val reason=reasons.keys.elementAtOrNull(index) ?: return@setPositiveButton
                button.isEnabled=false
                activity.lifecycleScope.launch {
                    try {
                        val response=RetrofitClient.getApiService(activity).reportIssue(SiteIssue(id,reason))
                        message(when {
                            response.isSuccessful -> "Сообщение передано администратору"
                            response.code()==429 -> "Слишком много сообщений. Попробуйте позже"
                            else -> "Не удалось отправить сообщение"
                        })
                    } catch (_: java.io.IOException) {
                        message("Нет связи с сервером")
                    } finally { button.isEnabled=true }
                }
            }.show().getButton(-1).isEnabled=false
    }

    private fun showPoint(id: Int) {
        dialog?.dismiss()
        val current = viewModel.pointsState.value.find { it.id == id } ?: return
        if (current.missing) {
            if (driver) return
            dialog = editor.open(current.lat, current.lng, current)
            return
        }
        val view = activity.layoutInflater.inflate(R.layout.marker_window, null)
        if (driver) view.findViewById<View>(R.id.edit_site).visibility = View.GONE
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
        val locationAction = view.findViewById<Button>(R.id.location_action)
        var extraFix: Location? = null
        var attempt: CancellationTokenSource? = null
        var started = 0L
        var nearby = false
        var tooFar = false
        fun cancelAttempt() {
            attempt?.cancel()
            attempt = null
        }
        fun bestLocation(): Location? {
            if (!preciseAllowed() || !locationEnabled()) return null
            val fromMap = map?.locationComponent?.takeIf {
                it.isLocationComponentActivated && it.isLocationComponentEnabled
            }?.lastKnownLocation
            val fixes = listOfNotNull(fromMap, extraFix).sortedByDescending { it.elapsedRealtimeNanos }
            return fixes.firstOrNull { it.usable() } ?: fixes.firstOrNull()
        }
        dialog = popup
        val slider = view.findViewById<SeekBar>(R.id.tank_seekbar)
        strip.choose = { slider.progress = it }
        val description = view.findViewById<TextView>(R.id.bubble_description)
        view.findViewById<TextView>(R.id.bubble_title).text =
            if (driver) "Вывоз · Площадка №$id" else "Площадка №$id"
        val minus = view.findViewById<Button>(R.id.minus)
        val plus = view.findViewById<Button>(R.id.plus)
        val save = view.findViewById<Button>(R.id.btn_tank_full)
        val problem = view.findViewById<Button>(R.id.problem)
        problem.setOnClickListener { reportProblem(id,problem) }
        val controls = view.findViewById<View>(R.id.count_controls)
        val bar = view.findViewById<com.google.android.material.progressindicator.LinearProgressIndicator>(R.id.fill_bar)
        val summary = view.findViewById<TextView>(R.id.fill_summary)
        val percentage = view.findViewById<TextView>(R.id.fill_percent)
        val confidence = view.findViewById<TextView>(R.id.confidence_label)
        val info = view.findViewById<TextView>(R.id.observation_info)
        var editing = false
        var original = current.fullCount
        var cycle = current.cycleId
        var selected = original != null
        var saving = false
        var own = current.ownCount
        fun render(count: Int) {
            confidence.visibility = if (editing) View.GONE else View.VISIBLE
            info.visibility = confidence.visibility
            val pct = if (selected) percent(count,slider.max) else -1
            summary.text = when {
                !selected -> "Всего баков: ${slider.max}"
                editing -> "Ваш выбор: $count из ${slider.max}"
                else -> "Полных: $count из ${slider.max}"
            }
            percentage.text = if (selected) "$pct%" else "—"
            bar.setIndicatorColor(tone(pct))
            bar.progress = pct.coerceAtLeast(0)
            strip.isEnabled = editing
            strip.update(count,slider.max)
            description.text = if (selected) "$count из ${slider.max}" else "—"
            strip.visibility = if (selected) View.VISIBLE else View.GONE
            minus.isEnabled = count > 0
            plus.isEnabled = count < slider.max
            if (driver) {
                val action = collectionAction(saving, viewModel.sync.value.online, nearby, tooFar)
                save.text = action.label
                save.isEnabled = action == CollectionAction.READY
                problem.isEnabled = !saving
                return
            }
            save.isEnabled = !editing || (nearby && selected && !saving && count != own)
            if (!editing) {
                save.text = "Указать заполненность"
                return
            }
            save.text = when {
                saving -> "Сохраняем…"
                !selected -> "Выберите количество"
                tooFar -> "Подойдите ближе к площадке"
                !nearby -> "Нужно определить расстояние"
                original == null -> "Сохранить · $count"
                count == own -> "Вы уже отметили"
                count == original -> "Подтвердить · $count"
                else -> "Сохранить · $original → $count"
            }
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
        var prompt: androidx.appcompat.app.AlertDialog? = null
        fun confirmCollection(site: MapPoint, result: VisitResult) {
            if (saving || !popup.isShowing) return
            val latest = viewModel.pointsState.value.find { it.id == id }
            if (latest == null || latest.missing || latest.revision != site.revision) {
                message("Данные площадки изменились. Проверьте их ещё раз")
                return
            }
            if (!viewModel.sync.value.online) {
                message("Нет связи. Вывоз не отправлен")
                return
            }
            val fix = bestLocation()
            val distance = FloatArray(1)
            if (fix == null || !fix.usable()) {
                message("Дождитесь точных координат и повторите подтверждение")
                return
            }
            Location.distanceBetween(fix.latitude, fix.longitude, site.lat, site.lng, distance)
            if (distance[0] > 100f) {
                message("Подойдите к площадке на 100 м или ближе")
                return
            }
            val request = FullCollection(id, site.revision, result.before, fix.latitude, fix.longitude,
                fix.accuracy, fix.ageNs() / 1_000_000L, result.outcome, result.emptied, result.reason)
            saving = true
            popup.setCancelable(false)
            popup.behavior.isDraggable = false
            render(slider.progress)
            activity.lifecycleScope.launch {
                val code = try {
                    RetrofitClient.getApiService(activity).collect(request).code()
                } catch (_: java.io.IOException) { null }
                message(when (code) {
                    204 -> when (result.outcome) {
                        "failed" -> "Причина передана диспетчеру"
                        "partial" -> "Частичный вывоз сохранён"
                        else -> "Полный вывоз с площадки №$id подтверждён"
                    }
                    401 -> "Сеанс завершён. Войдите заново"
                    403 -> "Нет прав на подтверждение вывоза"
                    404 -> "Площадка или функция вывоза недоступна"
                    409 -> "Данные изменились. Проверьте площадку заново"
                    422 -> "Проверьте точность GPS и расстояние до площадки"
                    else -> "Нет подтверждения от сервера. Проверьте статус перед повтором"
                })
                viewModel.fetchMarkers(id)
                if (code == 422) {
                    saving = false
                    popup.setCancelable(true)
                    popup.behavior.isDraggable = true
                    render(slider.progress)
                } else popup.dismiss()
            }
        }
        save.apply {
            setOnClickListener {
                val point = viewModel.pointsState.value.find { it.id == id } ?: return@setOnClickListener
                if (driver) {
                    if (!saving && prompt?.isShowing != true) {
                        prompt = collectionPrompt(activity, point, pages.address(point.lat, point.lng)) {
                            confirmCollection(point, it)
                        }
                    }
                    return@setOnClickListener
                }
                if (!editing) {
                    editing = true
                    controls.visibility = View.VISIBLE
                    render(slider.progress)
                    return@setOnClickListener
                }
                val location = bestLocation()
                if (location == null || !location.usable()) {
                    nearby = false
                    render(slider.progress)
                    message("Сначала нужно проверить расстояние до площадки")
                    return@setOnClickListener
                }
                val results = FloatArray(1)
                Location.distanceBetween(location.latitude, location.longitude, point.lat, point.lng, results)
                if (results[0] > 100f) {
                    message("Слишком далеко. Осталось ${kotlin.math.ceil(results[0] - 100f).toInt()} м")
                } else {
                    saving = true
                    render(slider.progress)
                    submitReport(id, slider.progress, location.latitude, location.longitude, original, cycle) { ok ->
                        saving = false
                        if (ok) popup.dismiss() else render(slider.progress)
                    }
                }
            }
        }
        slider.max = 0
        popup.show()
        fun renderInfo(point: MapPoint) {
            val age = if (point.updatedAt>0) relativeAge(point.updatedAt) else ""
            val support = if (point.support>0) "Поддержали: ${point.support} из ${point.reportCount.coerceAtLeast(point.support)}" else ""
            info.text = listOfNotNull(listOf(support,age).filter { it.isNotBlank() }.joinToString(" · "),
                    point.freshnessPercent?.takeIf { point.dataSource == "resident" && it > 0 }?.let {
                        "Вес с учётом времени: $it%"
                    },
                    point.lastCollectionAt?.takeIf { point.confidence != "collected" }?.let {
                        "Последний вывоз: " + relativeAge(it)
                    }).filter { it.isNotBlank() }.joinToString("\n")
        }
        val job = activity.lifecycleScope.launch {
            viewModel.pointsState.collect { points ->
                val point = points.find { it.id == id }
                if (point != null) {
                    own = point.ownCount
                    val sign = when (point.confidence) {
                        "high" -> "✓  "
                        "conflict" -> "⚠  "
                        "stale" -> "◷  "
                        "collected" -> "🚛  "
                        else -> ""
                    }
                    confidence.text = sign + point.statusLabel()
                    confidence.setTextColor(when(point.confidence) {
                        "high","collected" -> 0xff007450.toInt()
                        "pending" -> 0xff885500.toInt()
                        "conflict" -> 0xffb42318.toInt()
                        else -> 0xff54605d.toInt()
                    })
                    renderInfo(point)
                    render(slider.progress)
                }
                if (point == null || point.missing) popup.dismiss()
                else if (!saving && (slider.max != point.totalCapacity || point.fullCount != original || point.cycleId != cycle)) {
                    if (selected && slider.progress != original && slider.max == point.totalCapacity) {
                        message("Данные изменились. Проверьте новое количество")
                    }
                    original = point.fullCount
                    cycle = point.cycleId
                    selected = original != null
                    slider.max = point.totalCapacity
                    slider.progress = point.fullCount ?: 0
                    render(slider.progress)
                }
            }
        }
        fun showLocation(text: String, ok: Boolean, error: Boolean = false,
                         action: String? = null, distant: Boolean = false, click: () -> Unit = {}) {
            radius.text = text
            radius.setTextColor(when {
                ok -> 0xff215940.toInt()
                error -> 0xff92271b.toInt()
                else -> 0xff31465b.toInt()
            })
            radius.setBackgroundColor(when {
                ok -> 0xffeaf7ef.toInt()
                error -> 0xffffeee8.toInt()
                else -> 0xffedf3f8.toInt()
            })
            locationAction.visibility = if (action == null) View.GONE else View.VISIBLE
            locationAction.text = action
            locationAction.setOnClickListener { click() }
            if (nearby != ok || tooFar != distant) {
                tooFar = distant
                nearby = ok
                render(slider.progress)
            }
        }
        fun updateDistance() {
            if (!locationEnabled() || !preciseAllowed()) {
                cancelAttempt()
                extraFix = null
                if (!locationEnabled()) {
                    showLocation("Геолокация выключена. Включите её, чтобы проверить расстояние до площадки.",
                        false, true, "Включить геолокацию") {
                        activity.startActivity(android.content.Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS))
                    }
                } else {
                    showLocation("Для отметки разрешите приложению определять ваше точное местоположение.",
                        false, true, "Настроить доступ") {
                        activity.startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            android.net.Uri.parse("package:${activity.packageName}")))
                    }
                }
                return
            }
            val loc = bestLocation()
            val age = loc?.ageNs()
            val accuracy = loc?.takeIf { it.hasAccuracy() }?.accuracy
            if (loc != null && age != null && accuracy != null && usableFix(age, accuracy)) {
                cancelAttempt()
                val distance = FloatArray(1)
                Location.distanceBetween(loc.latitude,loc.longitude,current.lat,current.lng,distance)
                showLocation(distanceExplanation(distance[0]), distance[0]<=100f, distant=distance[0]>100f)
                return
            }
            if (needsLocationRequest(age, accuracy, attempt != null)) {
                started = SystemClock.elapsedRealtime()
                val token = CancellationTokenSource()
                attempt = token
                requestFix(token) { extraFix = it }
            }
            val elapsed = SystemClock.elapsedRealtime() - started
            val expired = elapsed >= LOCATION_WAIT_MS
            val hint = locationExplanation(age,accuracy,elapsed)
            showLocation(hint, false, expired, if (expired) "Повторить поиск" else null) {
                cancelAttempt()
                updateDistance()
            }
        }
        val distanceJob = activity.lifecycleScope.launch {
            activity.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                try {
                    while (popup.isShowing) {
                        viewModel.pointsState.value.find { it.id==id }?.let { renderInfo(it) }
                        updateDistance()
                        kotlinx.coroutines.delay(1000)
                    }
                } finally {
                    cancelAttempt()
                    extraFix = null
                }
            }
        }
        val syncJob = if (driver) activity.lifecycleScope.launch {
            viewModel.sync.collect { render(slider.progress) }
        } else null
        popup.setOnDismissListener {
            prompt?.dismiss()
            syncJob?.cancel()
            job.cancel()
            distanceJob.cancel()
        }
    }

    override fun onStart(owner: LifecycleOwner) = binding.mapView.onStart()
    override fun onResume(owner: LifecycleOwner) {
        binding.mapView.onResume()
        enableLocation()
        viewModel.fetchMarkers()
    }
    override fun onPause(owner: LifecycleOwner) = binding.mapView.onPause()
    override fun onStop(owner: LifecycleOwner) = binding.mapView.onStop()
    override fun onDestroy(owner: LifecycleOwner) {
        dialog?.dismiss()
        styleTimeout?.cancel()
        binding.pins.controller = null
        map = null
        binding.mapView.onDestroy()
    }
    private fun submitReport(id: Int, count: Int, lat: Double, lng: Double,
                                 original: Int?, cycle: Int, done: (Boolean) -> Unit) {
        activity.lifecycleScope.launch {
            try {
                val request = ReportRequest(id, count, lat, lng, original, cycle)
                val api = RetrofitClient.getApiService(activity)
                val primary = api.submitReport(request)
                val response = if (primary.code() == 404) {
                    val legacy = com.google.gson.Gson().toJsonTree(request).asJsonObject
                    legacy.add("fuel_count", legacy.remove("full_count"))
                    api.submitLegacyReport(legacy)
                } else primary
                when {
                    response.isSuccessful -> message("Отметка принята")
                    response.code() == 429 -> message("Слишком много отметок. Подождите минуту")
                    response.code() == 409 -> message("Количество уже изменили. Проверьте данные")
                    response.code() == 403 -> message("Подойдите к площадке на 100 м")
                    else -> message("Ошибка сохранения: ${response.code()}")
                }
                done(response.isSuccessful)
                if (response.isSuccessful || response.code() == 409) viewModel.fetchMarkers(id)
            } catch (e: java.io.IOException) {
                message("Нет связи с сервером. Попробуйте ещё раз")
                done(false)
            }
        }
    }
}
