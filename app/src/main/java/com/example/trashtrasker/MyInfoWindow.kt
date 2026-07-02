package com.example.trashtrasker


import android.widget.Button
import android.widget.SeekBar
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.DrawableCompat
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.Marker
import org.osmdroid.views.overlay.infowindow.InfoWindow

class MyInfoWindow(layoutResId: Int, mapView: MapView) : InfoWindow(layoutResId, mapView) {

    override fun onOpen(item: Any?) {
        val marker = item as Marker

        // Находим вьюхи из вашего XML
        val title = mView.findViewById<TextView>(R.id.bubble_title)
        val description = mView.findViewById<TextView>(R.id.bubble_description)
        val seekBar = mView.findViewById<SeekBar>(R.id.tank_seekbar)
        val btnSave = mView.findViewById<Button>(R.id.btn_tank_full)

        val totalTanks = 20
        title.text = marker.title

        // При открытии ставим текущее значение (если оно сохранено в snippet или другом месте)
        val currentFull = marker.snippet?.toIntOrNull() ?: 0
        seekBar.progress = currentFull
        description.text = "Заполнено: $currentFull из $totalTanks"

        seekBar.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                description.text = "Заполнено: $progress из $totalTanks"
                // Меняем цвет иконки прямо во время движения ползунка
                updateMarkerColor(marker, progress, totalTanks)
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })

        btnSave.setOnClickListener {
            val finalCount = seekBar.progress
            // TODO: Отправка на сервер finalCount
            marker.snippet = finalCount.toString() // Сохраняем локально
            marker.closeInfoWindow()
        }
    }

    private fun updateMarkerColor(marker: Marker, full: Int, total: Int) {
        val ratio = full.toFloat() / total
        val color = when {
            ratio <= 0.33 -> android.graphics.Color.RED
            ratio <= 0.66 -> android.graphics.Color.YELLOW
            else -> android.graphics.Color.GREEN
        }

        val context = mView.context
        val icon = ContextCompat.getDrawable(context, R.drawable.ic_trash_bin)?.mutate()
        icon?.let {
            DrawableCompat.setTint(it, color)
            marker.icon = it
        }
        mMapView.invalidate() // Перерисовываем карту
    }

    override fun onClose() {}
}
