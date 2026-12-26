package com.example.trashtrasker

import android.text.InputType
import android.widget.*
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.example.trashtrasker.api.RetrofitClient
import com.example.trashtrasker.api.SiteRequest
import com.example.trashtrasker.models.MapPoint
import kotlinx.coroutines.launch

internal class SiteEditor(private val activity: AppCompatActivity, private val refresh: () -> Unit) {
    fun open(lat: Double, lon: Double, site: MapPoint? = null, osm: Boolean = false): AlertDialog {
        val pad = (activity.resources.displayMetrics.density * 22).toInt()
        val form = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
        }
        fun label(value: String) = form.addView(TextView(activity).apply { text = value })
        fun number(title: String, value: Int?): EditText {
            label(title)
            return EditText(activity).apply {
                inputType = InputType.TYPE_CLASS_NUMBER
                hint = title
                if (value != null) setText(value.toString())
                form.addView(this)
            }
        }
        label("%.6f, %.6f".format(lat, lon))
        val known = site?.takeIf { it.totalCapacity > 0 }
        val capacity = number("Всего баков", known?.totalCapacity)
        val count = if (known == null) number("Сколько полных", null) else null
        if (known != null) label("Сейчас полных: ${known.fuelCount}. Изменить можно в карточке.")
        val status = TextView(activity).apply { form.addView(this) }
        val title = when {
            site?.missing == true -> "Восстановить площадку"
            site != null -> "Площадка №${site.id}"
            osm -> "Проверка площадки"
            else -> "Новая площадка"
        }
        val dialog = AlertDialog.Builder(activity).setTitle(title)
            .setView(ScrollView(activity).apply { addView(form) })
            .setNegativeButton("Отмена", null)
            .setPositiveButton(if (site?.missing == true) "Восстановить" else "Сохранить", null)
            .create()
        if (osm || site?.missing == false) {
            form.addView(Button(activity, null, android.R.attr.borderlessButtonStyle).apply {
                text = "Площадки здесь нет"
                isAllCaps = false
                setOnClickListener {
                    AlertDialog.Builder(activity).setTitle("Отметить отсутствие?")
                        .setMessage("На карте останется значок с крестиком. Нажмите на него, чтобы вернуть площадку.")
                        .setNegativeButton("Отмена", null)
                        .setPositiveButton("Отметить") { _, _ ->
                            submit(dialog, status, SiteRequest(site?.id, lat, lon, site?.totalCapacity ?: 0,
                                site?.fuelCount ?: 0, true, site?.revision ?: 0))
                        }.show()
                }
            })
        }
        dialog.show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val total = capacity.text.toString().toIntOrNull()
            if (total == null || total < 1) {
                capacity.error = "Укажите число баков от 1"
                return@setOnClickListener
            }
            val full = known?.fuelCount ?: count?.text.toString().toIntOrNull()
            if (full == null || full !in 0..total) {
                (count ?: capacity).error = if (known == null) "Введите число от 0 до $total"
                    else "Уже заполнено ${known.fuelCount} баков"
                return@setOnClickListener
            }
            submit(dialog, status, SiteRequest(site?.id, lat, lon, total, full, false, site?.revision ?: 0))
        }
        return dialog
    }

    private fun submit(dialog: AlertDialog, status: TextView, request: SiteRequest) {
        val save = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
        if (!save.isEnabled) return
        save.isEnabled = false
        status.text = "Сохранение…"
        activity.lifecycleScope.launch {
            try {
                val result = RetrofitClient.getApiService(activity).saveSite(request)
                if (result.isSuccessful) {
                    dialog.dismiss()
                    refresh()
                    Toast.makeText(activity, "Площадка сохранена", Toast.LENGTH_SHORT).show()
                } else if (result.code() == 409) {
                    refresh()
                    status.text = "Данные изменились или точка уже есть. Откройте её заново."
                } else if (result.code() == 404) {
                    status.text = "Обновите сервер на риге для работы с площадками."
                } else status.text = "Ошибка сервера: ${result.code()}"
            } catch (e: java.io.IOException) {
                status.text = "Нет связи с сервером. Повторите попытку."
            } finally {
                save.isEnabled = true
            }
        }
    }
}
