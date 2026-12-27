package com.example.trashtrasker.models

import com.google.gson.annotations.SerializedName

data class MapPoint(
    @SerializedName("id") val id: Int,
    @SerializedName("total_capacity") val totalCapacity: Int,
    @SerializedName("fuel_count") val fuelCount: Int,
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
