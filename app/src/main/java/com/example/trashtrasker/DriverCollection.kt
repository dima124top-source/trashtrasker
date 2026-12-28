package com.example.trashtrasker

import android.text.InputType
import android.widget.EditText
import android.widget.*
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import com.example.trashtrasker.models.MapPoint

internal enum class CollectionAction(val label: String) {
    SENDING("Сохраняем…"),
    OFFLINE("Для вывоза нужна связь"),
    DISTANT("Подойдите к площадке"),
    LOCATING("Проверяем расстояние"),
    READY("Результат выезда")
}

internal fun collectionAction(saving: Boolean, online: Boolean, nearby: Boolean, distant: Boolean) = when {
    saving -> CollectionAction.SENDING
    !online -> CollectionAction.OFFLINE
    distant -> CollectionAction.DISTANT
    !nearby -> CollectionAction.LOCATING
    else -> CollectionAction.READY
}

internal fun validBeforeCount(input: String, capacity: Int) =
    input.isEmpty() || (input.toIntOrNull()?.let { it in 0..capacity } == true)

internal data class VisitResult(val outcome:String, val before:Int?, val emptied:Int?, val reason:String? = null)

internal fun validPartial(before:Int?, emptied:Int?) =
    before != null && emptied != null && emptied > 0 && emptied < before

internal fun collectionPrompt(
    activity: AppCompatActivity, site: MapPoint, address: String, confirm: (VisitResult) -> Unit
): AlertDialog {
    val pad = (20 * activity.resources.displayMetrics.density).toInt()
    val form = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(pad, 0, pad, pad)
    }
    fun number(title:String) = EditText(activity).apply {
        inputType = InputType.TYPE_CLASS_NUMBER
        hint = title
        form.addView(this)
    }
    fun choice(items:List<String>) = Spinner(activity).apply {
        adapter = ArrayAdapter(activity, android.R.layout.simple_spinner_dropdown_item, items)
        form.addView(this)
    }
    val mode = choice(listOf("Выберите результат", "Полный вывоз", "Частичный вывоз", "Вывоз невозможен"))
    val before = number("Полных до вывоза")
    val emptied = number("Сколько полных опустошено")
    val reasons = listOf("", "access", "damage", "truck", "other")
    val reason = choice(listOf("Выберите причину","Нет подъезда","Повреждение бака","Поломка машины","Другая причина"))
    val info = TextView(activity).apply { form.addView(this) }
    mode.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
        override fun onNothingSelected(parent:AdapterView<*>) {}
        override fun onItemSelected(parent:AdapterView<*>, view:android.view.View?, pos:Int, id:Long) {
            before.visibility = if (pos in 1..2) 0 else 8
            emptied.visibility = if (pos == 2) 0 else 8
            reason.visibility = if (pos == 3) 0 else 8
            info.text = when(pos) {
                1 -> "Все баки пусты. Если не считали полные баки, оставьте поле пустым."
                2 -> "Укажите оба числа. На карте останется разница."
                3 -> "Заполненность не изменится. Причину увидит диспетчер."
                else -> ""
            }
        }
    }
    val warning = if (site.confidence == "collected") " · Вывоз уже отмечен" else ""
    val dialog = AlertDialog.Builder(activity)
        .setTitle("Результат выезда")
        .setMessage("№${site.id} · $address · Баков: ${site.totalCapacity}$warning")
        .setView(ScrollView(activity).apply { addView(form) })
        .setNegativeButton("Отмена", null)
        .setPositiveButton("Подтвердить", null).show()
    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
        val input = before.text.toString().trim()
        val n = input.toIntOrNull()
        val k = emptied.text.toString().toIntOrNull()
        val pos = mode.selectedItemPosition
        val result = when {
            pos == 3 && reason.selectedItemPosition > 0 ->
                VisitResult("failed", null, 0, reasons[reason.selectedItemPosition])
            pos !in 1..2 -> {
                info.text = "Выберите результат и при необходимости причину"
                return@setOnClickListener
            }
            !validBeforeCount(input, site.totalCapacity) || (pos == 2 && (n ?: 0) < 2) -> {
                before.error = "Введите число полных баков в пределах вместимости"
                return@setOnClickListener
            }
            pos == 1 -> VisitResult("full", n, n)
            validPartial(n,k) -> VisitResult("partial", n, k)
            else -> {
                emptied.error = "Введите число от 1 до ${(n ?: 1)-1}"
                return@setOnClickListener
            }
        }
        dialog.dismiss()
        confirm(result)
    }
    return dialog
}
