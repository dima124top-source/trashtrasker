package com.example.trashtrasker

import com.example.trashtrasker.api.UpdateFuelRequest
import com.example.trashtrasker.models.MapPoint
import com.google.gson.Gson
import org.junit.Assert.*
import org.junit.Test

class SiteStateTest {
    private val gson = Gson()
    private fun point(json: String) = gson.fromJson(json, MapPoint::class.java)

    @Test fun unknownAndZeroAreDifferent() {
        assertNull(point("""{"full_count":null,"fuel_count":null}""").fuelCount)
        assertEquals(0, point("""{"full_count":0,"cycle_id":1}""").fuelCount)
        assertEquals(3, point("""{"fuel_count":3}""").fuelCount)
    }

    @Test fun firstReportCarriesCycleAndUnknownState() {
        val body = gson.toJsonTree(UpdateFuelRequest(1, 0, 58.0, 97.0, null, 2)).asJsonObject
        assertTrue(body["previous_unknown"].asBoolean)
        assertEquals(2, body["cycle_id"].asInt)
        assertEquals(0, body["fuel_count"].asInt)
    }
}
