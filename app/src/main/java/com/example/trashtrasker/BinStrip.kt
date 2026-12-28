package com.example.trashtrasker

import android.content.Context
import android.graphics.*
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.View
import com.example.trashtrasker.models.MapPoint

internal fun MapPoint.markerValue(): Int = when {
    missing -> -2
    fullCount == null -> -1
    else -> percent(fullCount, totalCapacity)
}

internal fun relativeAge(time: Long, now: Long = System.currentTimeMillis()): String {
    val minutes = (now - time) / 60000
    return when {
        minutes < 1 -> "только что"
        minutes < 60 -> "$minutes мин назад"
        minutes < 1440 -> "${minutes/60} ч назад"
        else -> "${minutes/1440} дн. назад"
    }
}

internal fun fillHex(value: Int) = when {
    value < 0 -> "#657481"
    value == 100 -> "#CA343B"
    value >= 75 -> "#FC923C"
    value >= 50 -> "#F7D34D"
    else -> "#007650"
}

internal fun tone(value: Int) = Color.parseColor(fillHex(value))

internal fun percent(value: Int, total: Int) =
    (value * 100L / total.coerceAtLeast(1)).toInt().coerceIn(0,100)

internal fun pin(value: Int, density: Float, status: String = ""): Bitmap {
    val size = if (value == -1 && status.isEmpty()) 32 else 48
    val image = Bitmap.createBitmap((size*density).toInt(), ((size+6)*density).toInt(), Bitmap.Config.ARGB_8888)
    val c = Canvas(image)
    val r = size / 2f
    c.scale(density,density)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val tip = Path().apply { moveTo(r-9, size-6f); lineTo(r, size+5f); lineTo(r+9,size-6f); close() }
    paint.color = Color.WHITE
    c.drawPath(tip,paint)
    c.drawCircle(r,r,r,paint)
    val fill = if (status == "stale") -1 else value
    val ink = if (fill in 50..99) 0xff352408.toInt() else Color.WHITE
    paint.color = tone(fill)
    c.drawCircle(r,r,r-2,paint)
    paint.color = ink
    if (status=="pending" || status=="high") {
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 1.5f
        if (status=="pending") paint.pathEffect = DashPathEffect(floatArrayOf(5f,4f),0f)
        c.drawCircle(r,r,r-5,paint)
        paint.pathEffect = null
        paint.style = Paint.Style.FILL
    }
    paint.textAlign = Paint.Align.CENTER
    paint.typeface = Typeface.DEFAULT_BOLD
    paint.textSize = if (value < 0) 18f else 12f
    c.drawText(when(value) { -1 -> "?"; -2 -> "×"; else -> "$value%" },r,r-(paint.ascent()+paint.descent())/2,paint)
    if (status in listOf("high","conflict","collected","stale")) {
        c.translate(size-10f,10f)
        paint.color = Color.WHITE
        c.drawCircle(0f,0f,10f,paint)
        paint.color = when(status) {
            "conflict" -> 0xffb42318.toInt()
            "stale" -> 0xff536371.toInt()
            else -> 0xff086348.toInt()
        }
        when(status) {
            "collected" -> {
                c.drawRoundRect(-7f,-5f,1f,3f,1f,1f,paint)
                c.drawPath(Path().apply {
                    moveTo(2f,-3f);lineTo(5f,-3f);lineTo(7f,0f);lineTo(7f,3f);lineTo(2f,3f);close()
                },paint)
                for (x in listOf(-4f,4f)) c.drawCircle(x,4.5f,1.6f,paint)
            }
            "stale" -> {
                paint.style=Paint.Style.STROKE
                paint.strokeWidth=1.7f
                c.drawCircle(0f,0f,6.4f,paint)
                c.drawLine(0f,-4f,0f,0f,paint)
                c.drawLine(0f,0f,3f,2f,paint)
            }
            else -> {
                paint.textSize=15f
                c.drawText(if(status=="high") "✓" else "!",0f,5.5f,paint)
            }
        }
    }
    return image
}

class BinStrip(context: Context, attrs: AttributeSet) : View(context, attrs) {
    var choose: (Int) -> Unit = {}
    private var slots = 1
    private val columns get() = if (slots <= 8) slots else (slots + 1) / 2
    private var full = 0
    private var total = 1
    fun update(value: Int, capacity: Int) {
        total = capacity.coerceAtLeast(1)
        slots = minOf(total, 20)
        full = value
        contentDescription = "Полных баков: $full из $total"
        invalidate()
    }
    override fun performClick(): Boolean { super.performClick(); return true }
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (!isEnabled) return false
        if (event.actionMasked == MotionEvent.ACTION_UP) {
            val row = if (slots > 8 && event.y >= height / 2f) 1 else 0
            val i = (row * columns + (event.x * columns / width).toInt()).coerceIn(0,slots-1)
            val next = ((i+1L)*total/slots).toInt()
            choose(if (next == full) (i.toLong()*total/slots).toInt() else next)
            performClick()
        }
        return true
    }
    override fun onDraw(c: Canvas) {
        val w = width.toFloat()/columns
        val h = if (slots > 8) height/2f else height.toFloat()
        val scale = minOf(w/60f,h/80f)
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        repeat(slots) { i ->
            val active = (i+1L)*total/slots <= full
            c.save()
            c.translate(w*(i%columns+0.5f),h*(i/columns+0.5f))
            c.scale(scale,scale)
            p.color = Color.rgb(49,62,60)
            for (x in listOf(-15f,15f)) c.drawRoundRect(x-3,22f,x+3,33f,3f,3f,p)
            val dark = if (active) 0xffa72a37.toInt() else 0xff9daaa9.toInt()
            val light = if (active) 0xfff36b67.toInt() else 0xffe6eceb.toInt()
            p.shader = LinearGradient(-21f,0f,21f,0f,intArrayOf(dark,light,dark),null,Shader.TileMode.CLAMP)
            c.drawPath(Path().apply { moveTo(-21f,-20f); lineTo(21f,-20f); lineTo(17f,28f); lineTo(-17f,28f); close() },p)
            c.drawRoundRect(-10f,-33f,10f,-27f,3f,3f,p)
            c.drawRoundRect(-21f,-29f,21f,-20f,4f,4f,p)
            p.shader = null
            p.color = dark
            c.drawRoundRect(-24f,-24f,24f,-18f,2f,2f,p)
            p.textSize = 21f
            p.textAlign = Paint.Align.CENTER
            p.color = if (active) Color.WHITE else 0xff899695.toInt()
            c.drawText("♻︎",0f,12f,p)
            c.restore()
        }
    }
}
