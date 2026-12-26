package com.example.trashtrasker.api

import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.POST
import retrofit2.http.GET
import com.example.trashtrasker.models.MapPoint
import com.google.gson.annotations.SerializedName

// 1. Модель для обновления топлива (ваш текущий класс)
data class UpdateFuelRequest(
    @SerializedName("id") val id: Int,
    @SerializedName("fuel_count") val fuel_count: Int,
    @SerializedName("user_lat") val user_lat: Double,
    @SerializedName("user_lon") val user_lon: Double,
    @SerializedName("previous_count") val previousCount: Int
)

data class SiteRequest(
    val id: Int?, val lat: Double, val lon: Double,
    val total_capacity: Int, val fuel_count: Int,
    val missing: Boolean, val revision: Int
)

interface MapApiService {
    @POST("save_site")
    suspend fun saveSite(@Body site: SiteRequest): Response<Void>


    // 2. ДОБАВЛЯЕМ МЕТОД АВТОРИЗАЦИИ СЮДА
    @POST("api/auth/google") // Проверьте этот эндпоинт, когда будете настраивать сервер!
    suspend fun authWithGoogle(
        @Body request: AuthRequest
    ): Response<AuthResponse>

    // 3. Ваши текущие методы загрузки точек и обновления бака
    @GET("get_points")
    suspend fun getPoints(): List<MapPoint>

    @POST("update_fuel")
    suspend fun updateFuelStatus(@Body data: UpdateFuelRequest): Response<Void>
}
