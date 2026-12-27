package com.example.trashtrasker.viewmodel

import android.app.Application
import android.content.Context
import android.os.SystemClock
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.trashtrasker.BuildConfig
import com.example.trashtrasker.api.RetrofitClient
import com.example.trashtrasker.models.MapPoint
import com.google.gson.Gson
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import retrofit2.HttpException

data class MapSync(val lastSuccess: Long = 0, val online: Boolean = false,
                   val loading: Boolean = false, val revoked: Boolean = false)

internal data class Snapshot(val server: String, val time: Long, val points: List<MapPoint>)

internal fun mergeSite(points: List<MapPoint>, next: MapPoint): List<MapPoint> {
    val old = points.find { it.id == next.id } ?: return points + next
    if (old.revision > next.revision) return points
    // Aging can change the result without changing the site revision.
    return points.map { if (it.id == next.id) next else it }
}

// A single reader serializes responses. Changes arriving during a request are
// queued for the next read, including a second update to the same site.
internal class PendingReads {
    private val ids = linkedSetOf<Int>()
    private var full = false
    fun add(id: Int?) {
        if (id == null || ids.size >= 24) {
            ids.clear()
            full = true
        } else if (!full) ids.add(id)
    }
    fun hasNext() = full || ids.isNotEmpty()
    fun take(): Int? {
        if (full) { full = false; return null }
        return ids.first().also { ids.remove(it) }
    }
}

class MapViewModel(application: Application) : AndroidViewModel(application) {
    private val api = RetrofitClient.getApiService(application)
    private val prefs = application.getSharedPreferences("site_map", Context.MODE_PRIVATE)
    private val gson = Gson()
    private val _pointsState = MutableStateFlow<List<MapPoint>>(emptyList())
    val pointsState: StateFlow<List<MapPoint>> = _pointsState
    private val _sync = MutableStateFlow(MapSync())
    val sync: StateFlow<MapSync> = _sync
    private var pending = PendingReads()
    private var worker: Job? = null
    private var lastFull = 0L
    private var active = false
    private var socketReady = false

    fun restore(): Boolean {
        if (active) return _sync.value.lastSuccess > 0
        val raw = prefs.getString("snapshot", null) ?: return false
        val now = System.currentTimeMillis()
        return runCatching {
            val cache = gson.fromJson(raw, Snapshot::class.java)
            require(cache.server == BuildConfig.SERVER_URL && cache.time > 0)
            _pointsState.value = cache.points.map { it.offlineAt(now) }
            _sync.value = MapSync(lastSuccess = cache.time)
            true
        }.getOrElse { prefs.edit().clear().apply(); false }
    }

    fun open() {
        if (!active) restore()
        active = true
    }

    fun reset(revoked: Boolean = false) {
        active = false
        worker?.cancel()
        worker = null
        pending = PendingReads()
        socketReady = false
        lastFull = 0
        prefs.edit().clear().apply()
        _pointsState.value = emptyList()
        _sync.value = MapSync(revoked = revoked)
    }

    fun onConnection(connected: Boolean) {
        if (!active) return
        socketReady = connected
        if (connected) fetchMarkers()
        else {
            offline()
            // A forced disconnect can mean that an administrator revoked access.
            fetchMarkers()
        }
    }

    private fun offline() {
        val now = System.currentTimeMillis()
        _pointsState.value = _pointsState.value.map { it.offlineAt(now) }
        _sync.value = _sync.value.copy(online = false, loading = false)
    }

    fun tick() {
        if (!active || worker?.isActive == true) return
        val now = System.currentTimeMillis()
        val oldServer = pointsState.value.any { it.validUntil > now && it.nextChangeAt == 0L }
        val fullInterval = if (oldServer) 60_000L else 300_000L
        if (!_sync.value.online || !socketReady || SystemClock.elapsedRealtime()-lastFull >= fullInterval) {
            fetchMarkers()
        } else {
            pointsState.value.filter { it.nextChangeAt in 1L..now }.forEach { fetchMarkers(it.id) }
        }
    }

    fun fetchMarkers(id: Int? = null) {
        if (!active) return
        pending.add(if (_sync.value.online) id else null)
        if (worker?.isActive == true) return
        worker = viewModelScope.launch {
            // Coalesce the socket notification with the response to our own edit.
            delay(120)
            while (pending.hasNext()) {
                val target = pending.take()
                _sync.value = _sync.value.copy(loading = true)
                try {
                    val response = api.getPoints(target)
                    ensureActive()
                    val merged = if (target == null) response else {
                        val point = response.find { it.id == target }
                        if (point == null) { pending.add(null); continue }
                        mergeSite(_pointsState.value, point)
                    }
                    val now = System.currentTimeMillis()
                    if (target == null) lastFull = SystemClock.elapsedRealtime()
                    _pointsState.value = merged
                    _sync.value = MapSync(lastSuccess = now, online = true)
                    val raw = withContext(Dispatchers.Default) {
                        gson.toJson(Snapshot(BuildConfig.SERVER_URL, now, merged.map { it.copy(ownCount = null) }))
                    }
                    prefs.edit().putString("snapshot",raw).apply()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (e is HttpException && e.code() in listOf(401,403)) {
                        reset(revoked = true)
                        return@launch
                    }
                    if (target != null && e is HttpException && e.code() == 404) {
                        pending.add(null)
                        continue
                    }
                    pending = PendingReads()
                    offline()
                }
            }
        }
    }
}
