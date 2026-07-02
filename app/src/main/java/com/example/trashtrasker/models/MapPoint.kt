package com.example.trashtrasker.models

import com.google.gson.annotations.SerializedName
import com.mapbox.mapboxsdk.geometry.LatLng

data class MapPoint(
    @SerializedName("id") val id: Int,
    @SerializedName("total_capacity") val totalCapacity: Int,
    @SerializedName("fuel_count") val fuelCount: Int,
    @SerializedName("lat") val lat: Double, // Делаем плоскую структуру
    @SerializedName("lon") val lng: Double
)


data class Geometry(
    val type: String,
    val coordinates: List<Double> // Список из двух чисел: [0] - долгота, [1] - широта
)
