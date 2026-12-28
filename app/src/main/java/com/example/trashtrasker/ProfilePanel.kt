package com.example.trashtrasker

import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.view.Gravity
import android.widget.*
import androidx.appcompat.app.AlertDialog
import androidx.lifecycle.lifecycleScope
import com.example.trashtrasker.api.*
import kotlinx.coroutines.launch
import java.io.IOException
import java.text.DateFormat
import java.util.Date

private val avatars = listOf("🌱","🌲","🦊","🐻","🦉","🌍")

internal class ProfilePanel(private val host: MainActivity) : LinearLayout(host) {
    private val api = RetrofitClient.getApiService(host)
    private fun dp(n:Int) = (n * resources.displayMetrics.density).toInt()
    private fun label(value:String, size:Int, bold:Boolean=false) = TextView(host).apply {
        text = value
        textSize = size.toFloat()
        setTextColor(Color.rgb(25,54,46))
        if (bold) typeface = Typeface.DEFAULT_BOLD
        setPadding(0,dp(6),0,dp(6))
    }
    private fun action(title:String, run:()->Unit) = Button(host).apply {
        text = title
        isAllCaps = false
        setOnClickListener { run() }
    }
    init {
        orientation = VERTICAL
        load()
    }

    private fun load(before:Long?=null) {
        if (before == null) removeAllViews()
        val status = label("Загрузка…",14)
        addView(status)
        host.lifecycleScope.launch {
            val profile = try { api.profile(before).body() } catch (_:IOException) { null }
            if (status.parent != this@ProfilePanel) return@launch
            removeView(status)
            if (profile == null) {
                lateinit var retry:Button
                retry = action("Не удалось загрузить. Повторить") { removeView(retry); load(before) }
                addView(retry)
                return@launch
            }
            if (before == null) header(profile)
            val date = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT)
            for (item in profile.history) {
                val reward = when (item.verdict) {
                    "false_report", "abuse" -> " · Отклонено"
                    else -> if (item.score>0) "    +1 балл" else ""
                }
                addView(label("Площадка №${item.site}    ${item.beforeCount ?: "?"} → ${item.afterCount}$reward",16,true))
                addView(label(date.format(Date(item.time)),13))
            }
            if (profile.more) {
                lateinit var more:Button
                more = action("Показать ещё") { removeView(more); load(profile.history.last().id) }
                addView(more)
            }
        }
    }

    private fun header(p:Profile) {
        val card = LinearLayout(host).apply {
            orientation = VERTICAL
            setPadding(dp(16),dp(10),dp(16),dp(14))
            background = GradientDrawable().apply {
                setColor(Color.rgb(229,246,236))
                cornerRadius = dp(20).toFloat()
            }
        }
        card.addView(label(avatars[p.avatar]+"  "+p.name.ifBlank { "Участник" },23,true))
        card.addView(label(host.email,15))
        card.addView(label("Отметок: ${p.total}     Рейтинг: ${p.rating}",18,true))
        card.addView(label("За отметку — 1 балл раз в 24 часа на каждой площадке.",13))
        val roleName = when (p.role) {
            "admin" -> "Администратор"
            "dispatcher" -> "Диспетчер"
            "driver" -> "Водитель"
            else -> "Житель"
        }
        card.addView(label("Роль · $roleName", 15))
        p.trust?.let { trust ->
            val level = listOf("Низкое доверие","Новичок","Участник","Надёжный","Эксперт")[(trust/20).coerceIn(0,4)]
            card.addView(label("Доверие  $trust / 100  ·  $level",17,true))
            p.trustWeight?.let { weight ->
                card.addView(label("Вес новой отметки: ×" + weight.toString().replace('.', ','), 14))
            }
            card.addView(ProgressBar(host,null,android.R.attr.progressBarStyleHorizontal).apply {
                max = 100
                progress = trust
                progressTintList = android.content.res.ColorStateList.valueOf(Color.rgb(25,126,89))
            },-1,dp(12))
            card.addView(action("Как меняется доверие") {
                val changes = p.events.orEmpty().joinToString("\n") { event ->
                    val reason = when(event.reason) {
                        "peer" -> "Совпадение отметок"
                        "driver" -> "Водитель подтвердил число баков"
                        "verified" -> "Почта подтверждена"
                        "staff" -> "Проверено сотрудником"
                        "false_report" -> "Ложная отметка"
                        "manual" -> "Корректировка администратором"
                        else -> "Нарушение правил"
                    }
                    val date = DateFormat.getDateInstance(DateFormat.SHORT).format(Date(event.time))
                    val site = event.site?.let { " №$it" }.orEmpty()
                    "$date   ${if(event.delta>0) "+" else ""}${event.delta}   $reason$site"
                }
                AlertDialog.Builder(host).setTitle("Доверие к отметкам")
                    .setMessage("Старт — 30 баллов. Вес отметки зависит от доверия при отправке и снижается со временем.\n\nСовпадение с жителями: +1. Подтверждение водителем до вывоза: +3. Вместе до 10 баллов за 24 часа.\n\nПодтверждение почты: +3. Проверка сотрудником: +5. Ложная отметка: −5. Систематический обман: −20. Обычное расхождение не снижает доверие.\n\n"+changes.ifBlank { "Изменений пока нет" })
                    .setPositiveButton("Понятно",null).show()
            })
        }
        addView(card)
        addView(action("Изменить имя и аватар") { edit(p) })
        if (p.verified) addView(label("✓ Почта подтверждена",14))
        else addView(action("Подтвердить почту") { host.emailDialog(host.email,true) { load() } })
        addView(label("История отметок",19,true))
        if (p.total == 0) addView(label("Здесь появятся ваши изменения заполненности баков.",14))
    }

    private fun edit(p:Profile) {
        val name = EditText(host).apply {
            hint = "Имя"
            setSingleLine()
            filters = arrayOf(android.text.InputFilter.LengthFilter(40))
            setText(p.name)
        }
        val icons = Spinner(host).apply {
            adapter = ArrayAdapter(host,android.R.layout.simple_spinner_dropdown_item,avatars)
            setSelection(p.avatar)
        }
        val box = LinearLayout(host).apply {
            orientation = VERTICAL
            setPadding(dp(20),dp(8),dp(20),dp(8))
            addView(name)
            addView(label("Аватар",14))
            addView(icons,-1,dp(54))
        }
        val dialog = AlertDialog.Builder(host).setTitle("Мой профиль").setView(box)
            .setNegativeButton("Отмена",null).setPositiveButton("Сохранить",null).show()
        val save = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
        save.setOnClickListener {
            val value = name.text.toString().trim()
            if (value.isEmpty()) { name.error = "Введите имя"; return@setOnClickListener }
            save.isEnabled = false
            host.lifecycleScope.launch {
                val ok = try { api.editProfile(ProfileEdit(value,icons.selectedItemPosition)).isSuccessful }
                    catch (_:IOException) { false }
                save.isEnabled = true
                if (ok) { dialog.dismiss(); load() } else name.error = "Не удалось сохранить изменения"
            }
        }
    }
}

internal fun MainActivity.emailDialog(mail:String, verify:Boolean, done:()->Unit) {
    val api = RetrofitClient.getApiService(this)
    val request = EmailCode(if (verify) "verify" else "reset",mail)
    val code = EditText(this).apply {
        hint = "Код из 6 цифр"
        inputType = InputType.TYPE_CLASS_NUMBER
        filters = arrayOf(android.text.InputFilter.LengthFilter(6))
        isSaveEnabled = false
    }
    val password = EditText(this).apply {
        hint = "Новый пароль (10–128 символов)"
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        isSaveEnabled = false
    }
    val status = TextView(this).apply { text = if (verify) "Подтвердите адрес $mail и получите 3 балла доверия. Можно сделать это позже в профиле." else mail }
    val send = Button(this).apply { text = "Получить код" }
    val box = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        val gap = (20*resources.displayMetrics.density).toInt()
        setPadding(gap,gap,gap,gap)
        addView(status)
        addView(send)
        addView(code)
        if (!verify) addView(password)
    }
    val dialog = AlertDialog.Builder(this).setTitle(if (verify) "Подтверждение почты" else "Сброс пароля")
        .setView(ScrollView(this).apply { addView(box) }).setNegativeButton("Отмена",null)
        .setPositiveButton("Подтвердить",null).show()
    val confirm = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
    fun submit(check:Boolean) {
        if (check && code.length()!=6) {
            code.error = "Введите 6 цифр из письма"
            return
        }
        val data = if (!check) request else request.copy(code=code.text.toString(),password=if (verify) null else password.text.toString())
        if (check && !verify && password.length() !in 10..128) {
            password.error = "Введите от 10 до 128 символов"
            return
        }
        send.isEnabled = false
        confirm.isEnabled = false
        lifecycleScope.launch {
            val response = try { if (check) api.confirm(data) else api.sendCode(request) }
                catch (_:IOException) { null }
            if (!dialog.isShowing) return@launch
            send.isEnabled = true
            confirm.isEnabled = true
            status.text = when (response?.code()) {
                204 -> if (check) { dialog.dismiss(); done(); return@launch }
                       else {
                           code.requestFocus()
                           send.text = "Отправить повторно"
                           if (verify) "Письмо отправлено на $mail. Код действует 10 минут. Проверьте также папку «Спам»."
                           else "Если аккаунт существует, проверьте почту. Код действует 10 минут."
                       }
                409 -> { dialog.dismiss(); done(); return@launch }
                503 -> "Отправка писем на сервере недоступна."
                429 -> "Повторите через минуту."
                400 -> "Проверьте код и срок его действия."
                else -> "Не удалось выполнить запрос."
            }
        }
    }
    send.setOnClickListener { submit(false) }
    confirm.setOnClickListener { submit(true) }
}
