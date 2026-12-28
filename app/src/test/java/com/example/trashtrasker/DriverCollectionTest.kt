package com.example.trashtrasker

import com.example.trashtrasker.api.FullCollection
import com.example.trashtrasker.models.MapPoint
import com.google.gson.Gson
import org.junit.Assert.*
import org.junit.Test

class DriverCollectionTest {
    @Test fun partialRequiresBothCountsAndARemainder() {
        assertTrue(validPartial(4,3))
        for (n in listOf(null,0,-1,4,5)) assertFalse(validPartial(4,n))
        assertFalse(validPartial(null,1))
    }
    @Test fun onlyNearbyAndOnlineCanConfirm() {
        assertEquals(CollectionAction.READY, collectionAction(false,true,true,false))
        assertEquals(CollectionAction.OFFLINE, collectionAction(false,false,true,false))
        assertEquals(CollectionAction.SENDING, collectionAction(true,true,true,false))
        assertEquals(CollectionAction.LOCATING, collectionAction(false,true,false,false))
        assertEquals(CollectionAction.DISTANT, collectionAction(false,true,false,true))
    }

    @Test fun optionalObservationMustFitCapacity() {
        for (input in listOf("", "0", "5")) assertTrue(validBeforeCount(input,5))
        for (input in listOf("-1", "6", "1.5", "999999999999")) assertFalse(validBeforeCount(input,5))
    }

    @Test fun unknownAndZeroAreDifferentOnTheWire() {
        val data = FullCollection(7, 12, null, 58.0, 97.0, 14f, 530)
        val gson = Gson()
        val json = gson.toJsonTree(data).asJsonObject
        assertFalse(json.has("before_count"))
        assertEquals(530L, json["fix_age_ms"].asLong)
        assertEquals(14, json["accuracy_m"].asInt)
        assertEquals(58, json["user_lat"].asInt)
        assertEquals(97, json["user_lon"].asInt)
        assertEquals(0, gson.toJsonTree(data.copy(beforeCount=0)).asJsonObject["before_count"].asInt)
    }

    @Test fun offlineSnapshotCannotRecommendCollection() {
        val site = MapPoint(1, 5, 5, lat=58.0, lng=97.0, dispatch="route", validUntil=200)
        assertNull(site.offlineAt(100).dispatch)
        assertNull(site.offlineAt(201).dispatch)
    }
}
