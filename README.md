<div align="center">

# LJ Smart Cut Studio

**من تسجيل طويل لأول مونتاج على تايملاين Premiere**

Build a first cut from selected clips and review it in a new Premiere Pro sequence.

**Windows x64** · **Premiere Pro with CEP** · **3.0 beta** · Arabic interface

[**Download for Windows · تحميل لويندوز**](https://github.com/mohameddseyam-cell/LJ-Smart-Cut-Studio/releases/download/v3.0.1-beta/LJ-Smart-Cut-Studio-3.0-Windows-x64.zip) · [الدليل الكامل](docs/Guide-AR.md) · [English setup](#english-setup)

<img src="docs/ready.png" width="32%" alt="Select a clip and start the cut"> <img src="docs/cut.png" width="32%" alt="Audio processing in progress"> <img src="docs/done.png" width="32%" alt="Review the duration and pieces of the finished cut">

*Interactive preview · مثال توضيحي من المعاينة، من ٤ دقايق و٥١ ثانية إلى ٥٣ ثانية في ٢١ قطعة*

</div>

## قبل ما تبدأ

لو بتمنتج مقابلة أو شرح فيه محاولات متكررة، حدّد التسجيلات وخلّي Studio يجهّز نسخة أولى. راجع أماكن القطع بنفسك واضبط الفواصل بالفريم من تبويب **الإيقاع**.

> **خصوصية الصوت**  
> الوضع التلقائي ممكن يرفع صوت المقاطع المحددة والتعليمات إلى Google Gemini بحسابك. لو التسجيل خاص، اختار **الإعدادات ← مصدر الاختيار ← محلي، من غير رفع** قبل الضغط على العدسة. الطلب المخصّص محتاج Gemini.

## التثبيت على ويندوز

1. احفظ شغلك واقفل Premiere. نزّل حزمة **Windows x64** من الزر فوق. ملف **Source code** على GitHub ما فيهوش محرك التشغيل كامل.
2. فك الضغط بالكامل في مسار قصير. سيب ملفات الحزمة جنب بعض وشغّل **Install Windows.cmd** بحسابك العادي.
3. افتح Premiere واختار **Window → Extensions → LJ Smart Cut Studio**. في بعض الإصدارات هتلاقيها في **Extensions (Legacy)**.
4. لو هتستخدم Gemini، اضغط **تسجيل الدخول بجوجل**. استخدم Edge أو Brave المثبّت على جهازك. الاستوديو بيفتح ملف متصفح منفصل.

لشرح التثبيت بالصور المتحركة افتح **Setup-demo.html** من الحزمة في المتصفح.

## جرّب أول قص

1. احفظ نسخة من المشروع وابدأ بمقطع كلام قصير بصوته المرتبط. اتأكد إن المدة تحت العدسة مطابقة للتحديد.
2. اختار **افتراضي** للتجربة الأولى. لو عايز اختيار حسب المحتوى، جرّب **مخصّص** واكتب «خلّي آخر محاولة كاملة لكل جملة، وشيل التكرار والتجارب الناقصة».
3. اضغط العدسة مرة واحدة. بعد الاستيراد افتح السيكوينس اللي اسمه بينتهي بـ **_CUT**. اسمع أول وآخر كلمة حوالين كل قطع وتأكد إن الصوت متزامن.
4. لو النتيجة قص سكتات بس، راجع رسالة **مساعدة** ودليل الاختيار. احتفظ بمجلد **LJ_SmartCut** لأن المشروع ممكن يعتمد على ملفاته.

## English setup

1. Save your project and quit Premiere Pro. Extract the complete Windows ZIP and run **Install Windows.cmd** as your usual Windows user. The package includes a private Python runtime, NumPy and FFmpeg.
2. Open **Window → Extensions** or **Extensions (Legacy) → LJ Smart Cut Studio**. Your Premiere build must support CEP panels.
3. **Choose how to handle audio before starting.** Automatic mode can send selected audio and your prompt to Google Gemini. Sign in through the panel using Edge or Brave for this workflow. For offline selection, press F2 and choose **محلي، من غير رفع** under **مصدر الاختيار**. Use a prepared guide or silence trimming. Custom prompts require Gemini.
4. Select linked clips, check the duration and click the lens. Review the imported **_CUT** sequence for sync and clipped words. Keep the **LJ_SmartCut** folder with your project.

### Troubleshooting

| Symptom | What to check |
| --- | --- |
| Panel missing | Restart Premiere and check CEP support and the Legacy menu. |
| Engine unavailable | Extract the entire ZIP again, including Runtime.zip. Run the installer and check **النظام**. |
| Unexpected cuts | Inspect **مساعدة** for a silence-only fallback. Test with a single clip at normal speed before trying complex timelines. |

### Inside this repository

[Panel files](panel) include the CEP interface, Premiere host scripts, Python engine and browser companion. Download [Preview.html](docs/Preview.html) and open it locally to try a simulated edit without Premiere. The screenshots above come from that demo.

The release uses the 3.0 package name and panel build 3.0.1. [Release files and SHA-256](https://github.com/mohameddseyam-cell/LJ-Smart-Cut-Studio/releases/tag/v3.0.1-beta) · [Report a problem](https://github.com/mohameddseyam-cell/LJ-Smart-Cut-Studio/issues/new)

When reporting a problem, include your Premiere version, workflow and error text. Remove personal paths, account details and client media.

Created by **Mohamed Seyam**.
