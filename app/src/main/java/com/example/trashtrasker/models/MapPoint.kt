package com.example.trashtrasker.models

import com.google.gson.annotations.SerializedName

data class MapPoint(
    @SerializedName("id") val id: Int,
    @SerializedName("total_capacity") val totalCapacity: Int,
    @SerializedName(value = "full_count", alternate = ["fuel_count"]) val fuelCount: Int?,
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
    val validUntil: Long = 0,
    val updatedAt: Long = 0,
    val ownCount: Int? = null
)


data class Geometry(
    val type: String,
    val coordinates: List<Double> // Список из двух чисел: [0] - долгота, [1] - широта
)
