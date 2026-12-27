package com.example.trashtrasker

import android.content.Context
import android.graphics.*
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.View

internal fun tone(value: Int) = Color.parseColor(when {
    value < 0 -> "#657481"
    value == 100 -> "#CE3933"
    value >= 75 -> "#B87600"
    else -> "#007650"
})

internal fun percent(value: Int, total: Int) =
    (value * 100L / total.coerceAtLeast(1)).toInt().coerceIn(0,100)

internal fun pin(value: Int, density: Float, status: String = ""): Bitmap {
    val size = if (value == -1) 32 else 46
    val image = Bitmap.createBitmap((size*density).toInt(), ((size+6)*density).toInt(), Bitmap.Config.ARGB_8888)
    val c = Canvas(image)
    val r = size / 2f
    c.scale(density,density)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val tip = Path().apply { moveTo(r-9, size-5f); lineTo(r, size+5f); lineTo(r+9,size-5f); close() }
    paint.color = Color.WHITE
    c.drawPath(tip,paint)
    c.drawCircle(r,r,r,paint)
    paint.color = tone(if (status == "stale") -1 else value)
    c.drawCircle(r,r,r-2,paint)
    paint.color = Color.WHITE
    paint.textAlign = Paint.Align.CENTER
    paint.typeface = Typeface.DEFAULT_BOLD
    paint.textSize = if (value < 0) 17f else 12f
    c.drawText(when(value) { -1 -> "?"; -2 -> "×"; else -> "$value%" },r,r-(paint.ascent()+paint.descent())/2,paint)
    if (status.isNotEmpty()) {
        val x = size - 9f
        c.drawCircle(x,9f,9f,paint)
        paint.color = Color.parseColor(when (status) {
            "high" -> "#096349"
            "conflict" -> "#B42318"
            "pending" -> "#965400"
            else -> "#536371"
        })
        paint.textSize = 14f
        val sign = when (status) { "collected" -> "↻"; "high" -> "✓"; "conflict" -> "!"; "pending" -> "?"; else -> "–" }
        c.drawText(sign,x,9f-(paint.ascent()+paint.descent())/2,paint)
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
            val dark = if (active) 0xff00583b.toInt() else 0xff9daaa9.toInt()
            val light = if (active) 0xff17ad72.toInt() else 0xffe6eceb.toInt()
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
