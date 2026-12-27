package com.example.trashtrasker.viewmodel

import android.app.Application
import android.widget.Toast
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.trashtrasker.api.RetrofitClient
import com.example.trashtrasker.models.MapPoint
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// 1. Меняем ViewModel() на AndroidViewModel(application) для безопасного доступа к контексту
class MapViewModel(application: Application) : AndroidViewModel(application) {

    private val _pointsState = MutableStateFlow<List<MapPoint>>(emptyList())
    val pointsState: StateFlow<List<MapPoint>> = _pointsState

    private var generation = 0

    fun fetchMarkers() {
        val request = ++generation
        viewModelScope.launch {
            try {
                // 2. Вызываем getApiService, передавая контекст приложения getApplication()
                val response = RetrofitClient.getApiService(getApplication())
                    .getPoints()

                if (request == generation) _pointsState.value = response
            } catch (e: Exception) {
                if (request != generation || e is kotlinx.coroutines.CancellationException) return@launch
                val now = System.currentTimeMillis()
                _pointsState.value = pointsState.value.map {
                    if (it.validUntil in 1L..now || it.updatedAt in 1L..(now - 1_800_000L))
                        it.copy(confidence = "stale", support = 0, ownCount = null)
                    else it
                }
                withContext(Dispatchers.Main) {
                    Toast.makeText(
                        getApplication(),
                        "Ошибка загрузки маркеров: ${e.message}",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }
    }
}
