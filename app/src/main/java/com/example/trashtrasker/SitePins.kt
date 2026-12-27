package com.example.trashtrasker

import android.content.Context
import android.graphics.*
import android.util.AttributeSet
import android.view.View
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.geojson.Feature
import org.maplibre.geojson.Point

class SitePins(context:Context, attrs:AttributeSet):View(context,attrs) {
    private data class Site(val feature:Feature, val coordinate:LatLng, val key:Int)
    private val icons = mutableMapOf<Pair<Int,String>,Bitmap>()
    private val drawn = mutableListOf<Pair<RectF,Feature>>()
    private var sites = emptyList<Site>()
    var controller: MapLibreMap? = null
    fun update(list:List<Feature>) {
        sites = list.map {
            val p = it.geometry() as Point
            Site(it,LatLng(p.latitude(),p.longitude()),it.getStringProperty("icon").removePrefix("bin-").toInt())
        }.sortedByDescending { it.key }
        invalidate()
    }
    fun hit(point:PointF) = drawn.firstOrNull { it.first.contains(point.x,point.y) }?.second
    override fun onDraw(canvas:Canvas) {
        drawn.clear()
        val projection = controller?.projection ?: return
        for (site in sites) {
            val p = projection.toScreenLocation(site.coordinate)
            val status = if (site.feature.hasProperty("confidence")) site.feature.getStringProperty("confidence") else ""
            val icon = icons.getOrPut(site.key to status) { pin(site.key,resources.displayMetrics.density,status) }
            val left = p.x - icon.width/2f
            val top = p.y - icon.height
            val bounds = RectF(left,top,left+icon.width,p.y)
            if (!bounds.intersects(0f,0f,width.toFloat(),height.toFloat())) continue
            if (drawn.any { RectF.intersects(it.first,bounds) }) continue
            canvas.drawBitmap(icon,left,top,null)
            drawn.add(bounds to site.feature)
        }
    }
}
