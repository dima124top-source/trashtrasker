package com.example.trashtrasker.api

import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.POST
import retrofit2.http.GET
import com.example.trashtrasker.models.MapPoint
import com.google.gson.annotations.SerializedName

data class ReportRequest(
    @SerializedName("id") val id: Int,
    @SerializedName("full_count") val fullCount: Int,
    @SerializedName("user_lat") val user_lat: Double,
    @SerializedName("user_lon") val user_lon: Double,
    @SerializedName("previous_count") val previousCount: Int?,
    @SerializedName("cycle_id") val cycleId: Int,
    @SerializedName("previous_unknown") val previousUnknown: Boolean = previousCount == null
)

data class SiteIssue(val id: Int, val reason: String)

data class SiteRequest(
    val id: Int?, val lat: Double, val lon: Double,
    val total_capacity: Int, @SerializedName("full_count") val fullCount: Int?,
    val missing: Boolean, val revision: Int,
    @SerializedName("fuel_count") private val legacyCount: Int? = fullCount
)

data class Credentials(val email: String, val password: String)
data class Account(val email: String, val role:String? = null)
data class Session(val email: String, val token: String, val role:String? = null)

data class FullCollection(
    val id:Int, val revision:Int,
    @SerializedName("before_count") val beforeCount:Int?,
    @SerializedName("user_lat") val latitude:Double,
    @SerializedName("user_lon") val longitude:Double,
    @SerializedName("accuracy_m") val accuracy:Float,
    @SerializedName("fix_age_ms") val fixAgeMs:Long,
    val outcome:String = "full", val emptied:Int? = beforeCount, val reason:String? = null
)

data class Report(val id:Long, val site:Int, val beforeCount:Int?, val afterCount:Int, val time:Long, val score:Int, val verdict:String? = null)
data class TrustEvent(val time:Long, val reason:String, val delta:Int, val site:Int?)
data class Profile(val trust:Int?, val trustWeight:Double?, val events:List<TrustEvent>?, val name:String, val avatar:Int, val verified:Boolean, val total:Int,
                   val rating:Int, val more:Boolean, val history:List<Report>, val role:String? = null)
data class ProfileEdit(val name:String, val avatar:Int)
data class EmailCode(val purpose:String, val email:String, val code:String?=null, val password:String?=null)

interface MapApiService {
    @POST("api/driver/visit")
    suspend fun collect(@Body data:FullCollection): Response<Void>

    @GET("api/profile")
    suspend fun profile(@retrofit2.http.Query("before") before:Long?): Response<Profile>

    @POST("api/profile")
    suspend fun editProfile(@Body edit:ProfileEdit): Response<Void>

    @POST("api/auth/code")
    suspend fun sendCode(@Body data:EmailCode): Response<Void>

    @POST("api/auth/confirm")
    suspend fun confirm(@Body data:EmailCode): Response<Void>

    @POST("api/auth/login")
    suspend fun login(@Body credentials: Credentials): Response<Session>

    @POST("api/auth/register")
    suspend fun register(@Body credentials: Credentials): Response<Session>

    @GET("api/auth/me")
    suspend fun account(): Response<Account>

    @POST("api/auth/logout")
    suspend fun logout(): Response<Void>

    @POST("api/site-issues")
    suspend fun reportIssue(@Body issue: SiteIssue): Response<Void>

    @POST("save_site")
    suspend fun saveSite(@Body site: SiteRequest): Response<Void>


    // 2. ДОБАВЛЯЕМ МЕТОД АВТОРИЗАЦИИ СЮДА
    @POST("api/auth/google") // Проверьте этот эндпоинт, когда будете настраивать сервер!
    suspend fun authWithGoogle(
        @Body request: AuthRequest
    ): Response<AuthResponse>

    @GET("get_points")
    suspend fun getPoints(@retrofit2.http.Query("id") id: Int? = null): List<MapPoint>

    @POST("update_fuel")
    suspend fun submitLegacyReport(@Body data: com.google.gson.JsonObject): Response<Void>

    @POST("api/reports")
    suspend fun submitReport(@Body data: ReportRequest): Response<Void>
}
