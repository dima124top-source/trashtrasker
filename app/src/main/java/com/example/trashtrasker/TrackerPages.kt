package com.example.trashtrasker

import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.view.*
import android.view.inputmethod.InputMethodManager
import android.widget.*
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.widget.doAfterTextChanged
import com.example.trashtrasker.databinding.ActivityMainBinding
import org.maplibre.geojson.Feature
import org.maplibre.geojson.Point
import kotlin.math.*

internal class TrackerPages(
    private val a: AppCompatActivity,
    private val b: ActivityMainBinding,
    private val driver: Boolean,
    private val redraw: () -> Unit,
    private val select: (Feature) -> Unit
) {
    private val green = tone(0)
    private val ink = Color.rgb(25,36,33)
    private val grey = Color.rgb(86,99,97)
    private val prefs = a.getSharedPreferences("tracker_ui",0)
    private val labels = mutableMapOf<Pair<Double,Double>,String>()
    private data class Address(val lat:Double,val lon:Double,val text:String)
    private val addresses by lazy {
        a.assets.open("addresses.tsv").bufferedReader().useLines { lines ->
            lines.drop(1).map { line ->
                val parts = line.split('\t')
                Address(parts[0].toDouble(),parts[1].toDouble(),parts[2])
            }.toList()
        }
    }
    fun address(lat:Double,lon:Double):String = labels.getOrPut(lat to lon) {
        var nearest = 150.0
        var name = "%.5f, %.5f".format(lat,lon)
        for (item in addresses) {
            if (abs(item.lat-lat)>0.0014) continue
            val dist = hypot((item.lat-lat)*111300,(item.lon-lon)*58400)
            if (dist<nearest) {
                nearest = dist
                name = "Рядом с домом · ${item.text}"
            }
        }
        name
    }
    private fun label(f:Feature):String {
        val p = f.geometry() as Point
        return address(p.latitude(),p.longitude()).substringAfter("· ")
    }
    private fun dp(n:Int) = (n*a.resources.displayMetrics.density).roundToInt()
    private fun round(color:Int,r:Int) = GradientDrawable().apply {
        cornerRadius = dp(r).toFloat()
        setColor(color)
    }
    private fun text(value:String,size:Int=15,bold:Boolean=false,color:Int=ink) = TextView(a).apply {
        text = value
        textSize = size.toFloat()
        setTextColor(color)
        if (bold) typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER_VERTICAL
    }
    private fun column() = LinearLayout(a).apply { orientation = LinearLayout.VERTICAL }
    private var features = emptyList<Feature>()
    private var filter = 0
    private var tab = R.id.tab_pin
    private var query = ""
    private var rows = column()
    private val updates = mutableListOf<String>()
    private var previous = emptyMap<Int,String>()
    private val back = object:OnBackPressedCallback(false) {
        override fun handleOnBackPressed() { b.nav.selectedItemId = R.id.tab_pin }
    }
    private fun value(f:Feature) = f.getStringProperty("icon").removePrefix("bin-").toInt()
    fun filtered() = features.filter {
        if (driver) when(filter) {
            1 -> it.getStringProperty("dispatch") == "route"
            2 -> it.getStringProperty("confidence") == "collected"
            else -> true
        } else when(filter) { 1 -> value(it)==100; 2 -> value(it)==-1; else -> true }
    }
    fun update(items:List<Feature>) {
        features = items
        val sites = items.filter { it.hasProperty("site") }
        val current = sites.associate { it.getNumberProperty("site").toInt() to it.getStringProperty("detail") }
        for ((id,detail) in current) {
            if (previous.containsKey(id) && previous[id]!=detail) {
                updates.add(0,"Площадка №$id · $detail")
                if (updates.size>50) updates.removeAt(50)
            }
        }
        previous = current
        rerender()
    }
    fun setup() {
        a.onBackPressedDispatcher.addCallback(a,back)
        b.nav.setOnItemSelectedListener {
            tab = it.itemId
            back.isEnabled = tab!=R.id.tab_pin
            query = ""
            page()
            true
        }
        mapControls()
    }
    private fun chips(parent:LinearLayout) {
        val line = LinearLayout(a)
        val filters = if (driver) listOf("Все","К вывозу","Вывезено") else listOf("Все","Полные","На проверке")
        filters.forEachIndexed { index,title ->
            val selected = index==filter
            val chip = text(title,13,true,if(selected) Color.WHITE else ink).apply {
                gravity = Gravity.CENTER
                background = round(if(selected) green else Color.WHITE,22)
                elevation = dp(2).toFloat()
                setPadding(dp(14),0,dp(14),0)
                setOnClickListener {
                    filter=index
                    mapControls()
                    if(tab==R.id.tab_bins) page()
                    redraw()
                }
            }
            line.addView(chip,LinearLayout.LayoutParams(-2,dp(40)).apply { marginEnd=dp(7) })
        }
        line.addView(text("Обозначения",13,true,green).apply {
            gravity=Gravity.CENTER
            background=round(Color.WHITE,22)
            setPadding(dp(14),0,dp(14),0)
            setOnClickListener { legend() }
        },-2,dp(40))
        val scroll = HorizontalScrollView(a).apply {
            isHorizontalScrollBarEnabled=false
            setPadding(dp(2),dp(10),dp(2),dp(10))
            addView(line)
        }
        parent.addView(scroll,-1,-2)
    }
    private fun legend() {
        val list=column()
        list.setPadding(dp(20),dp(12),dp(16),0)
        list.addView(text("Заполненность",16,true))
        for ((value,range) in listOf(25 to "0–49%",60 to "50–74%",80 to "75–99%",100 to "100%")) {
            val row=LinearLayout(a).apply { gravity=Gravity.CENTER_VERTICAL }
            row.addView(View(a).apply { background=round(tone(value),6) },dp(34),dp(12))
            row.addView(text(range,14,false,ink).apply { setPadding(dp(16),0,0,0) })
            list.addView(row,-1,dp(30))
        }
        list.addView(text("Достоверность и статус",16,true).apply { setPadding(0,dp(16),0,dp(4)) })
        for ((value,status,title) in listOf(
            Triple(25,"high","Подтверждено жителями"),
            Triple(25,"pending","Одна отметка"),
            Triple(25,"conflict","Отметки расходятся"),
            Triple(0,"collected","Вывоз подтверждён"),
            Triple(-1,"stale","Данные устарели"),
            Triple(-1,"","Заполненность неизвестна"),
            Triple(-2,"","Площадка отсутствует")
        )) {
            val row=LinearLayout(a).apply { gravity=Gravity.CENTER_VERTICAL }
            row.addView(ImageView(a).apply {
                setImageBitmap(pin(value,a.resources.displayMetrics.density,status))
            },dp(44),dp(48))
            row.addView(text(title,14,false,ink).apply { setPadding(dp(12),0,0,0) })
            list.addView(row,-1,dp(54))
        }
        androidx.appcompat.app.AlertDialog.Builder(a).setTitle("Обозначения на карте")
            .setView(ScrollView(a).apply { addView(list) }).setPositiveButton("Закрыть",null).show()
    }

    private fun mapControls() {
        b.mapControls.removeAllViews()
        val search = text(if (driver) "Водитель · Богучаны" else "Богучаны",18,true).apply {
            background = round(Color.WHITE,19)
            setPadding(dp(16),0,dp(16),0)
            elevation = dp(4).toFloat()
            setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.nav_bins,0,R.drawable.nav_search,0)
            compoundDrawablePadding=dp(12)
            setOnClickListener {
                b.nav.selectedItemId=R.id.tab_bins
                val input=b.page.findViewWithTag<EditText>("address")
                input?.requestFocus()
                input?.post { keyboard().showSoftInput(input,InputMethodManager.SHOW_IMPLICIT) }
            }
        }
        b.mapControls.addView(search,-1,dp(55))
        chips(b.mapControls)
    }
    private fun keyboard() = a.getSystemService(android.content.Context.INPUT_METHOD_SERVICE) as InputMethodManager
    private fun page() {
        keyboard().hideSoftInputFromWindow(b.root.windowToken,0)
        b.page.removeAllViews()
        b.page.visibility = if (back.isEnabled) View.VISIBLE else View.GONE
        if (!back.isEnabled) return
        b.page.addView(text(when(tab) {
            R.id.tab_bins -> "Площадки"
            R.id.tab_bell -> "Уведомления"
            else -> "Профиль"
        },28,true),-1,dp(74))
        if (tab==R.id.tab_bins) {
            val search=EditText(a).apply {
                tag="address"
                hint="Адрес рядом или № площадки"
                textSize=16f
                setSingleLine()
                background=round(Color.rgb(242,246,244),15)
                setPadding(dp(14),0,dp(10),0)
                setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.nav_search,0,0,0)
                compoundDrawablePadding=dp(8)
                setText(query)
                doAfterTextChanged { query=it.toString(); rerender() }
            }
            b.page.addView(search,-1,dp(52))
            chips(b.page)
        }
        rows=column()
        b.page.addView(ScrollView(a).apply { addView(rows) },-1,-1)
        rerender()
    }
    private fun rerender() {
        if(tab==R.id.tab_pin) return
        rows.removeAllViews()
        if(tab==R.id.tab_user) {
            rows.addView(ProfilePanel(a as MainActivity),-1,-2)
            rows.addView(Button(a).apply {
                text = "Выйти из аккаунта"
                setOnClickListener {
                    (a as MainActivity).logout(this)
                }
            })
            rows.addView(text("Настройки на этом устройстве",15,false,grey))
            rows.addView(CheckBox(a).apply {
                text="Показывать отсутствующие площадки"
                isChecked=prefs.getBoolean("missing",true)
                setOnCheckedChangeListener { _, yes ->
                    prefs.edit().putBoolean("missing",yes).apply()
                    redraw()
                }
            },-1,dp(70))
            rows.addView(text("Чтобы добавить площадку, удерживайте точку на карте. Заполненность можно изменить в радиусе 100 м.",15,false,grey))
            return
        }
        if(tab==R.id.tab_bell) {
            rows.addView(text("Изменения за этот сеанс",15,false,grey))
            for (item in updates.ifEmpty { listOf("Новых изменений пока нет") })
                rows.addView(text(item,16,true),-1,dp(66))
            return
        }
        val needle=query.trim().lowercase().replace('ё','е').removePrefix("№").trim()
        val results=filtered().filter { visible(it) }.sortedByDescending { value(it) }
            .filter { label(it).lowercase().replace('ё','е').contains(needle) ||
                (it.hasProperty("site") && it.getNumberProperty("site").toString()==needle) }
        rows.addView(text(if (results.isEmpty()) "Площадки не найдены" else
            "Найдено: ${results.size} · Адрес ближайшего дома",13,false,grey),-1,dp(36))
        for (f in results) {
            val v=value(f)
            val line=LinearLayout(a).apply { gravity=Gravity.CENTER_VERTICAL; minimumHeight=dp(86) }
            val ring=object:View(a) {
                override fun onDraw(c:Canvas) {
                    val p=Paint(Paint.ANTI_ALIAS_FLAG)
                    val r=width/2f
                    p.style=Paint.Style.STROKE
                    p.strokeWidth=dp(4).toFloat()
                    p.color=0xffe6ede9.toInt()
                    c.drawCircle(r,r,r-p.strokeWidth,p)
                    p.color=tone(if (f.hasProperty("confidence") && f.getStringProperty("confidence")=="stale") -1 else v)
                    p.strokeCap=Paint.Cap.ROUND
                    val m=p.strokeWidth
                    c.drawArc(m,m,width-m,height-m,-90f,maxOf(0,v)*3.6f,false,p)
                    p.style=Paint.Style.FILL
                    if (v in 50..99) p.color=ink
                    p.textAlign=Paint.Align.CENTER
                    p.textSize=dp(if(v<0) 20 else 13).toFloat()
                    p.typeface=Typeface.DEFAULT_BOLD
                    c.drawText(when(v){-1->"?";-2->"×";else->"$v%"},r,r-(p.ascent()+p.descent())/2,p)
                }
            }
            line.addView(ring,dp(58),dp(58))
            val details=column().apply {
                setPadding(dp(12),dp(10),dp(6),dp(10))
                addView(text(label(f),17,true))
                val detail=if(f.hasProperty("site")) "№${f.getNumberProperty("site")} · ${f.getStringProperty("detail")}" else "Не проверено"
                addView(text(detail,14,false,grey).apply { setPadding(0,dp(4),0,0) })
            }
            line.addView(details,LinearLayout.LayoutParams(0,-2,1f))
            line.addView(text("›",26,false,grey))
            line.setOnClickListener { b.nav.selectedItemId=R.id.tab_pin; select(f) }
            rows.addView(line,-1,-2)
            rows.addView(View(a).apply { setBackgroundColor(0xffe4ebe6.toInt()) },-1,dp(1))
        }
    }
    fun visible(f:Feature)=value(f)!=-2 || prefs.getBoolean("missing",true)
}
