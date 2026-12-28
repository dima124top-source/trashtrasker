package com.example.trashtrasker.models

import com.google.gson.annotations.SerializedName

data class MapPoint(
    @SerializedName("id") val id: Int,
    @SerializedName("total_capacity") val totalCapacity: Int,
    @SerializedName(value = "full_count", alternate = ["fuel_count"]) val fullCount: Int?,
    @SerializedName("cycle_id") val cycleId: Int = 0,
    @SerializedName("last_collection_at") val lastCollectionAt: Long? = null,
    @SerializedName("data_source") val dataSource: String? = null,
    @SerializedName("report_count") val reportCount: Int = 0,
    @SerializedName("lat") val lat: Double, // Делаем плоскую структуру
    @SerializedName("lon") val lng: Double,
    val missing: Boolean = false,
    val revision: Int = 0,
    val confidence: String? = null,
    val support: Int = 0,
    val freshnessPercent: Int? = null,
    val nextChangeAt: Long = 0,
    val validUntil: Long = 0,
    val updatedAt: Long = 0,
    val ownCount: Int? = null,
    val dispatch: String? = null
) {
    fun offlineAt(now: Long): MapPoint {
        // The server alone knows the current schedule and the ages of other votes.
        if (validUntil !in 1L..now) return copy(freshnessPercent = null, dispatch = null)
        return copy(fullCount = null, confidence = "stale", support = 0,
            ownCount = null, reportCount = 0, freshnessPercent = 0, dispatch = null)
    }
}


data class Geometry(
    val type: String,
    val coordinates: List<Double> // Список из двух чисел: [0] - долгота, [1] - широта
)
