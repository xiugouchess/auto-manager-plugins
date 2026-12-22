// billing.js —— 注入 Google One，用 Play Billing 查询商品并拉起收银台
//
// 由 g1billing.py 通过 frida 加载。改 CFG 即可换商品/顺序/替换模式。
// 本脚本**绝不点击「订阅」**：只调用 launchBillingFlow 把面板弹出来。
//
// ============================ 回调为什么以前拿不到 ============================
// 以前整条链路都跑在 DexClassLoader 加载的第二份 billing（9.1.0）上：
//   · launchBillingFlow 真正启动的是清单里注册的 ProxyBillingActivity，
//     而 ActivityThread 只认 app 自己的 classloader —— 它给出的是 Google One
//     自带的那一份 ProxyBillingActivity。
//   · 成交结果由**那一个** ProxyBillingActivity 通过 app 自己的
//     BillingBroadcastManager 广播回来，只有 app 自身 classloader 下的
//     BillingClient 实例注册的 receiver 才收得到。
//   · 于是 dex 那份额外实例永远等不到 onPurchasesUpdated；真被调到一次时，
//     参数 BillingResult 来自 app classloader，在 JS 侧按 dex classloader
//     解析成同名但不同 Class 的对象 → "Cast from X to X isn't possible"。
//
// 现在的取回调方案（三条通道并行，谁先到用谁，任何一条单独都能成交）：
//   1. impl=app：直接用 app 自带的 BillingClient 查询/拉起，classloader 同源，
//      onPurchasesUpdated 正常回调（默认实现，最直接）。
//   2. 广播钩子：hook app 自己的 BillingBroadcastManager$BillingBroadcastReceiver
//      .onReceive 与 ProxyBillingActivity(.V2).onActivityResult，直接读 Intent
//      里的 INAPP_PURCHASE_DATA / INNAPP_PURCHASE_DATA_LIST。
//   3. AIDL 轮询：绕过 BillingClient，直接 bind InAppBillingService 调
//      getPurchases(4)，拿全量已购并和启动时的基线做 diff —— 不依赖任何监听器，
//      进程被杀前拿到的购买也照样能读出来。
// ============================================================================
//
// 与原版的关键差别（Billing 5.2.1 vs 9.1.0）：
//   5.2.1 只有全局 SubscriptionUpdateParams.setReplaceProrationMode(mode)，
//         它把「整笔订阅」当成一个整体替换 —— 想保留 base plan、只换掉某个
//         add-on，做不到，只能整单换成新商品，于是 Ultra 会当场按正价扣款。
//   9.1.0 新增 BillingFlowParams.ProductDetailsParams
//         .setSubscriptionProductReplacementParams(...)，即逐个商品决定替换语义。
//   本脚本对两者都做能力探测：有 per-product 就用 per-product，没有就退回全局。
//
// ReplacementMode 常量：
//   0 UNKNOWN_REPLACEMENT_MODE   1 WITH_TIME_PRORATION   2 CHARGE_PRORATED_PRICE
//   3 WITHOUT_PRORATION          4 CHARGE_FULL_PRICE     5 DEFERRED
//   6 KEEP_EXISTING   ← 只有 9.x 的 per-product 版本才有
//
// 事件（send 回 Python）：
//   impl / dex_loaded / api_ok / setup / query_sent / pd / offer / chosen /
//   launched / purchase_cb / cb_err / cb_broadcast / cb_activity / cb_aidl
//   no_activity / no_offer / query_err / launch_err / boot_err / api_missing

var CFG = {
    // 要查询的商品（顺序无关，全部一起查，一次 query 拿全）
    products: ["g1.30gb"],

    // 收银台里要提交的清单：每项 {product, offerId?, offerToken?, replace?}
    flow: [
        { product: "g1.30gb" }
    ],

    // 全局旧 purchaseToken：替换/升级必须有它，否则服务端不知道你在改哪笔订阅
    oldPurchaseToken: "",

    // 全局升级参数（整单替换语义）。留空 = 不设，只用 per-product
    globalUpdateMode: -1,

    module: "/data/local/tmp/module_billing910.apk",
    queryOnly: false,

    // 用哪份 billing 实现：
    //   "auto"  —— app 自带的够新就用 app（回调才收得到），否则退回 DexClassLoader
    //   "app"   —— 强制 app 自带
    //   "dex"   —— 强制 DexClassLoader 里的 9.1.0
    impl: "auto",

    // 链式第二步：首次购买回调里用新 token 立刻发起的替换。
    // null = 不做第二步。
    // mode 用全局退订态替换（5 = DEFERRED），不要用 per-product 的 6。
    followup: null,

    // 事件 JSONL 文件名（位于 Google One 私有 cache 目录内，避免 stdio 块缓冲与 SELinux 限制）
    eventFile: ""
};

var dexLoader = null, ctx = null, bc = null, PD_CACHE = {}, followupStarted = false;
// LOADER = 本次活动所有 SDK 调用的 classloader：app 自带 = null，DexClassLoader = dexLoader
var LOADER = null, IMPL = "app", HAS_PER_PRODUCT = false;
var EVENT_SEQ = 0, EVENT_PATH = "", PENDING_EVENT_LINES = [];

function _appendEventLines(lines) {
    if (!EVENT_PATH || !lines || !lines.length) return;
    try {
        Java.performNow(function () {
            var FOS = Java.use("java.io.FileOutputStream");
            var JStr = Java.use("java.lang.String");
            var fos = FOS.$new(EVENT_PATH, true);
            try {
                for (var i = 0; i < lines.length; i++) {
                    var bytes = JStr.$new(lines[i] + "\n").getBytes("UTF-8");
                    fos.write(bytes);
                }
                fos.flush();
            } finally {
                fos.close();
            }
        });
    } catch (e) {}
}

function _initEventPath() {
    if (!ctx || !CFG.eventFile) return;
    try {
        EVENT_PATH = String(ctx.getCacheDir().getAbsolutePath()) + "/" + String(CFG.eventFile);
        if (PENDING_EVENT_LINES.length) {
            var batch = PENDING_EVENT_LINES.slice();
            PENDING_EVENT_LINES = [];
            _appendEventLines(batch);
        }
    } catch (e) {}
}

function S(o) {
    try {
        o._seq = ++EVENT_SEQ;
        var line = JSON.stringify(o);
        try { console.log("__G1EV__" + line); } catch (e1) {}
        if (EVENT_PATH) {
            _appendEventLines([line]);
        } else if (CFG.eventFile) {
            PENDING_EVENT_LINES.push(line);
        }
        try { send(o); } catch (e2) {}
    } catch (e) {}
}

function withLoader(loader, fn) {
    var prev = Java.classFactory.loader;
    Java.classFactory.loader = loader;
    try { return fn(); } finally { Java.classFactory.loader = prev; }
}

function hasMethod(clsName, m, loader) {
    return withLoader(loader, function () {
        try {
            var c = Java.use(clsName);
            return c[m] !== undefined && c[m] !== null;
        } catch (e) { return false; }
    });
}

function brief(t, n) {
    t = String(t || "");
    n = n || 200;
    return t.length > n ? t.slice(0, n) : t;
}

// ============================================================ 启动
Java.perform(function () {
    try {
        Java.classFactory.loader = null;
        ctx = Java.use("android.app.ActivityThread").currentApplication().getApplicationContext();
        _initEventPath();
    } catch (e) {
        S({ ev: "boot_err", stage: "ctx", m: brief(e, 300) });
        return;
    }

    // ---- 选实现 ----
    // app 自带必须同时满足：能异步查商品（5+）；如果要做 followup，还要能设替换模式。
    var appAsync = hasMethod("com.android.billingclient.api.BillingClient",
                             "queryProductDetailsAsync", null);
    var appUpd = hasMethod("com.android.billingclient.api.BillingFlowParams$SubscriptionUpdateParams",
                           "setSubscriptionReplacementMode", null)
              || hasMethod("com.android.billingclient.api.BillingFlowParams$SubscriptionUpdateParams",
                           "setReplaceProrationMode", null);
    var appUsable = appAsync && (!CFG.followup || appUpd);

    var wantDex = false;
    if (CFG.impl === "dex") wantDex = true;
    else if (CFG.impl === "app") wantDex = false;
    else wantDex = !appUsable;          // auto

    if (wantDex) {
        try {
            var DexClassLoader = Java.use("dalvik.system.DexClassLoader");
            dexLoader = DexClassLoader.$new(
                CFG.module,
                ctx.getCodeCacheDir().getAbsolutePath(),
                null,
                ctx.getClassLoader()
            );
            LOADER = dexLoader;
            // Frida 16.x Java.registerClass 的 JNI 回调跳板在异步回调触发时使用当前
            // Java.classFactory.loader 解析参数类型；Google One 主类加载器不含未混淆的
            // com.android.billingclient.api.*，必须保持 loader 指向 dexLoader（其 parent 为
            // ctx.getClassLoader()，可正常加载所有系统与宿主类）。
            Java.classFactory.loader = LOADER;
            IMPL = "dex";
            S({ ev: "dex_loaded", module: CFG.module });
        } catch (e) {
            S({ ev: "boot_err", stage: "dex", m: brief(e, 300) });
            return;
        }
    } else {
        LOADER = null;
        Java.classFactory.loader = null;
        IMPL = "app";
    }
    S({ ev: "impl", use: IMPL, app_async: !!appAsync, app_update: !!appUpd });

    // ---- 依赖探针 ----
    var need = [
        "com.android.billingclient.api.BillingClient",
        "com.android.billingclient.api.BillingFlowParams",
        "com.android.billingclient.api.BillingFlowParams$ProductDetailsParams",
        "com.android.billingclient.api.BillingFlowParams$SubscriptionUpdateParams",
        "com.android.billingclient.api.QueryProductDetailsParams"
    ];
    var missing = [];
    withLoader(LOADER, function () {
        for (var i = 0; i < need.length; i++) {
            try { Java.use(need[i]); } catch (e) { missing.push(need[i]); }
        }
    });
    if (missing.length) {
        S({ ev: "api_missing", missing: missing, impl: IMPL });
        return;
    }
    S({ ev: "api_ok", impl: IMPL });

    HAS_PER_PRODUCT = withLoader(LOADER, function () {
        try {
            Java.use("com.android.billingclient.api.BillingFlowParams$ProductDetailsParams$SubscriptionProductReplacementParams");
            return true;
        } catch (e) { return false; }
    });
    S({ ev: "per_product_support", ok: HAS_PER_PRODUCT });

    // ---- 建 BillingClient（app 实现时 loader=null，回调才同源） ----
    try {
        withLoader(LOADER, function () {
            var BillingClient = Java.use("com.android.billingclient.api.BillingClient");
            var PUL = Java.use("com.android.billingclient.api.PurchasesUpdatedListener");
            var L = Java.registerClass({
                name: "g1.L" + Date.now(),
                implements: [PUL],
                methods: {
                    onPurchasesUpdated: function (br, list) {
                        // loader 与实现同源时这里能正常读；dex 实现时参数来自 app
                        // classloader，可能读不了 —— 那就交给广播/AIDL 通道。
                        var code = -1, msg = "", rows = [];
                        try {
                            code = br.getResponseCode();
                            msg = brief(br.getDebugMessage(), 200);
                            var n = list ? list.size() : 0;
                            for (var i = 0; i < n; i++) {
                                rows.push(purchaseRow(list.get(i)));
                            }
                        } catch (e0) {
                            S({ ev: "cb_err", src: "listener", m: brief(e0, 200) });
                            return;
                        }
                        S({ ev: "cb_listener", code: code, n: rows.length });
                        deliverPurchase(rows, "listener", code, msg);
                    }
                }
            });
            var b = BillingClient.newBuilder(ctx).setListener(L.$new());
            // 7.x+ 需要 PendingPurchasesParams；更老的版本没有无参重载
            var pendingOk = false;
            try {
                var PPP = Java.use("com.android.billingclient.api.PendingPurchasesParams");
                b = b.enablePendingPurchases(
                    PPP.newBuilder().enableOneTimeProducts().enablePrepaidPlans().build()
                );
                pendingOk = true;
            } catch (e) {
                try { b = b.enablePendingPurchases(); pendingOk = true; }
                catch (e2) { S({ ev: "pending_warn", m: brief(e2, 160) }); }
            }
            S({ ev: "pending", ok: pendingOk });
            bc = b.build();
        });
    } catch (e) {
        S({ ev: "boot_err", stage: "build", m: brief(e, 300) });
        return;
    }

    // ---- 连接 ----
    try {
        withLoader(LOADER, function () {
            var SLL = Java.use("com.android.billingclient.api.BillingClientStateListener");
            var SL = Java.registerClass({
                name: "g1.S" + Date.now(),
                implements: [SLL],
                methods: {
                    onBillingSetupFinished: function (r) {
                        var code = -1, msg = "";
                        try { code = r.getResponseCode(); msg = brief(r.getDebugMessage(), 200); }
                        catch (e) { S({ ev: "setup_err", m: brief(e, 160) }); }
                        S({ ev: "setup", code: code, msg: msg });
                        if (code === 0) {
                            // 先发 query（回调靠主线程 Looper 派发）；仅在非 queryOnly 时
                            // 才在独立线程启动 AIDL 基线采集，只让出当前 tick 不做 800ms 硬等。
                            doQuery();
                            if (!CFG.queryOnly) {
                                setTimeout(startAidl, 50);
                            }
                        }
                    },
                    onBillingServiceDisconnected: function () { S({ ev: "disc" }); }
                }
            });
            bc.startConnection(SL.$new());
        });
    } catch (e) {
        S({ ev: "boot_err", stage: "connect", m: brief(e, 300) });
    }
});

// ============================================================ 查询
function querySubs(products, clsPrefix, onResponse) {
    withLoader(LOADER, function () {
        var QP = Java.use("com.android.billingclient.api.QueryProductDetailsParams");
        var PQ = Java.use("com.android.billingclient.api.QueryProductDetailsParams$Product");
        var PDL = Java.use("com.android.billingclient.api.ProductDetailsResponseListener");

        var arr = Java.use("java.util.ArrayList").$new();
        for (var i = 0; i < products.length; i++) {
            arr.add(PQ.newBuilder().setProductId(products[i]).setProductType("subs").build());
        }

        var L = Java.registerClass({
            name: clsPrefix + Date.now(),
            implements: [PDL],
            methods: {
                onProductDetailsResponse: function (br, res) {
                    // 关键：回调进来时 classFactory.loader 是调用方上下文，不一定等于
                    // LOADER。先显式切回 LOADER 再交给下游，否则 res 的方法在错误
                    // 的 loader 下解析成 undefined，抛 "TypeError: not a function"，
                    // 整批 offer 会静默丢失（表现就是"查了但没结果"）。
                    S({ ev: "pd_enter", tag: clsPrefix });
                    var saved = Java.classFactory.loader;
                    Java.classFactory.loader = LOADER;
                    try {
                        onResponse(br, res);
                    } catch (e) {
                        S({ ev: "pd_handler_err", tag: clsPrefix, m: brief(e, 300) });
                    } finally {
                        Java.classFactory.loader = saved;
                    }
                }
            }
        });
        bc.queryProductDetailsAsync(QP.newBuilder().setProductList(arr).build(), L.$new());
    });
}

function doQuery() {
    try {
        querySubs(CFG.products, "g1.Q", onProducts);
        S({ ev: "query_sent", n: CFG.products.length, impl: IMPL });
    } catch (e) {
        S({ ev: "query_err", m: brief(e, 300) });
    }
}

function onProducts(br, res) {
    try {
        withLoader(LOADER, function () {
            // 9.x：第二个参数是 QueryProductDetailsResult（有 getProductDetailsList），
            // 5.x 是 List。两者都要能用，所以先探类型而不是直接 cast。
            var list = null;
            var listErr = "";
            try {
                if (res && typeof res.getProductDetailsList === "function") {
                    list = res.getProductDetailsList();
                } else {
                    list = Java.cast(res, Java.use("java.util.List"));
                }
            } catch (e) {
                listErr = String(e).slice(0, 160);
                try { list = Java.cast(res, Java.use("java.util.List")); }
                catch (e2) { listErr += " | " + String(e2).slice(0, 160); }
            }
            var PD = Java.use("com.android.billingclient.api.ProductDetails");
            var SOD = Java.use("com.android.billingclient.api.ProductDetails$SubscriptionOfferDetails");
            var PP = Java.use("com.android.billingclient.api.ProductDetails$PricingPhase");

            var n = list ? list.size() : 0;
            var code = -1;
            try { code = br.getResponseCode(); }
            catch (e) { S({ ev: "br_err", m: brief(e, 160) }); }
            S({ ev: "pd", code: code, n: n, list_err: listErr });

            for (var i = 0; i < n; i++) {
                var pd = Java.cast(list.get(i), PD);
                var pid = String(pd.getProductId());
                PD_CACHE[pid] = pd;
                S({
                    ev: "product",
                    pid: pid,
                    title: String(pd.getTitle() || ""),
                    name: String(pd.getName() || "")
                });

                var offs = pd.getSubscriptionOfferDetails();
                if (!offs) { S({ ev: "no_offers", pid: pid }); continue; }

                var jn = offs.size();
                for (var j = 0; j < jn; j++) {
                    var o = Java.cast(offs.get(j), SOD);
                    var phases = o.getPricingPhases().getPricingPhaseList();
                    var desc = [];
                    for (var k = 0; k < phases.size(); k++) {
                        var p = Java.cast(phases.get(k), PP);
                        desc.push({
                            micros: String(p.getPriceAmountMicros()),
                            price: String(p.getFormattedPrice() || ""),
                            currency: String(p.getPriceCurrencyCode() || ""),
                            period: String(p.getBillingPeriod() || ""),
                            count: p.getBillingCycleCount(),
                            mode: p.getRecurrenceMode()
                        });
                    }
                    S({
                        ev: "offer",
                        pid: pid,
                        offerId: String(o.getOfferId() || ""),
                        basePlanId: String(o.getBasePlanId() || ""),
                        token: String(o.getOfferToken() || ""),
                        phases: desc,
                        free: desc.length > 0 && desc[0].micros === "0"
                    });
                }
            }
        });
    } catch (e) {
        S({ ev: "query_err", m: brief(e, 300) });
    }

    if (CFG.queryOnly) {
        S({ ev: "query_only_done" });
        return;
    }
    tryLaunch();
}

// ============================================================ 拿前台 Activity
function getActivity() {
    Java.classFactory.loader = null;
    try {
        var Activity = Java.use("android.app.Activity");
        var AT = Java.use("android.app.ActivityThread");
        var acts = AT.currentActivityThread().mActivities.value;
        var it = acts.values().iterator();
        var best = null, hostFallback = null, anyFallback = null;
        while (it.hasNext()) {
            var rec = it.next();
            var f = rec.getClass().getDeclaredField("activity");
            f.setAccessible(true);
            var a = Java.cast(f.get(rec), Activity);
            if (!a || a.isFinishing() || a.isDestroyed()) continue;
            var clsName = "";
            try { clsName = String(a.getClass().getName() || ""); } catch (e2) {}
            var isProxy = clsName.indexOf("ProxyBilling") >= 0;
            var paused = false;
            try {
                var pf = rec.getClass().getDeclaredField("paused");
                pf.setAccessible(true);
                paused = Boolean(pf.getBoolean(rec));
            } catch (e3) {}
            if (!isProxy && !paused) { best = a; break; }
            if (!isProxy && !hostFallback) hostFallback = a;
            if (!anyFallback) anyFallback = a;
        }
        return best || hostFallback || anyFallback;
    } catch (e) {
        S({ ev: "act_err", m: brief(e, 200) });
    } finally {
        Java.classFactory.loader = LOADER;
    }
    return null;
}

// ============================================================ 回调通道
// 三条通道都归一到 deliverPurchase(rows, src, code, msg)：
//   rows = [{token, state, products, sig}]
//   统一 state 语义：0=已购 1=已取消 2=待处理 -1=未知
var cbPhase = "initial";        // "initial" | "followup" | "done"
var cbDelivered = false;        // 首单是否已经送出过成交
var followupDelivered = false;  // 第二步是否已经送出过成交
var baselineTokens = [];        // 当前阶段基线 token，用来做 diff
var baselineSigs = [];          // 当前阶段基线签名（兼容 DEFERRED 同 token 变更）
var baselineReady = false;
var hooksInstalled = false;
var aidlBinder = null, aidlConn = null, watchTimer = null;

function purchaseRow(obj) {
    var row = { token: "", state: -1, products: "", sig: "" };
    try {
        // 回调里的对象可能来自 app classloader，直接调方法最稳，不 cast
        // Purchase.PurchaseState: 1=PURCHASED, 2=PENDING, 0=UNSPECIFIED
        // 归一化到 AIDL JSON 语义（0=已购, 1=已取消, 2=待处理）
        try {
            var psCode = Number(obj.getPurchaseState());
            if (psCode === 1) row.state = 0;
            else if (psCode === 2) row.state = 2;
            else row.state = -1;
        } catch (e) {}
        try { row.token = String(obj.getPurchaseToken() || ""); } catch (e) {}
        try {
            var ps = obj.getProducts();
            row.products = String(ps ? ps.toString() : "");
        } catch (e) {}
        try {
            var orig = String(obj.getOriginalJson() || "");
            row.sig = orig || (row.token + "|" + row.products + "|" + row.state);
        } catch (e) {
            row.sig = row.token + "|" + row.products + "|" + row.state;
        }
    } catch (e) { S({ ev: "row_err", m: brief(e, 160) }); }
    return row;
}

function rowFromJson(txt) {
    try {
        var raw = String(txt);
        var d = JSON.parse(raw);
        var pids = d.productIds || d.productId || [];
        if (typeof pids === "string") pids = [pids];
        var tok = String(d.purchaseToken || "");
        var st = Number(d.purchaseState === undefined ? -1 : d.purchaseState);
        var prods = pids.join(",");
        return {
            token: tok,
            state: st,
            products: prods,
            sig: raw || (tok + "|" + prods + "|" + st)
        };
    } catch (e) {
        S({ ev: "json_err", m: brief(e, 160) });
        return null;
    }
}

function _recordBaseline(rowsArr) {
    for (var i = 0; i < rowsArr.length; i++) {
        var r = rowsArr[i];
        if (!r) continue;
        if (r.token && baselineTokens.indexOf(r.token) < 0) {
            baselineTokens.push(r.token);
        }
        if (r.sig && baselineSigs.indexOf(r.sig) < 0) {
            baselineSigs.push(r.sig);
        }
    }
}

function deliverPurchase(rows, src, code, msg) {
    if (cbPhase === "done") return;
    if (cbPhase === "initial" && cbDelivered) return;
    if (cbPhase === "followup" && followupDelivered) return;

    var rowsArr = rows || [];

    // listener 返回明确错误/取消（code != 0），立即上报，避免调用方干等超时
    if (src === "listener" && code !== undefined && Number(code) !== 0) {
        var errEv = (cbPhase === "followup") ? "chain_purchase_cb" : "purchase_cb";
        if (cbPhase === "followup") {
            followupDelivered = true;
            cbPhase = "done";
        } else {
            cbDelivered = true;
            cbPhase = "done";
        }
        stopWatch();
        S({ ev: errEv, src: src, code: Number(code), msg: msg || "", n: 0 });
        return;
    }

    // AIDL 是轮询，不是事件：第一次读到的全量当作基线，不算成交。
    // 监听器 / 广播 / ProxyBillingActivity 都是真事件，不受基线影响。
    if (src === "aidl" && !baselineReady) {
        _recordBaseline(rowsArr);
        baselineReady = true;
        S({ ev: "aidl_baseline", n: baselineTokens.length });
        return;
    }

    var usable = [];
    for (var i = 0; i < rowsArr.length; i++) {
        var r = rowsArr[i];
        if (!r || !r.token) continue;
        if (src !== "listener") {
            var isOldToken = baselineTokens.indexOf(r.token) >= 0;
            if (cbPhase === "initial" && isOldToken) continue;
            if (cbPhase === "followup" && isOldToken && (!r.sig || baselineSigs.indexOf(r.sig) >= 0)) {
                continue;
            }
        }
        usable.push(r);
    }
    if (rowsArr.length) {
        S({
            ev: "cb_seen", src: src, phase: cbPhase,
            code: (code === undefined ? -1 : code),
            n: usable.length, total: rowsArr.length,
            baseline_ready: baselineReady
        });
    }
    if (!usable.length) return;

    if (cbPhase === "followup") {
        followupDelivered = true;
        cbPhase = "done";
        stopWatch();
        S({ ev: "chain_purchase_cb", src: src, code: 0, msg: msg || "", n: usable.length });
        return;
    }

    cbDelivered = true;
    var pick = usable[0];
    S({ ev: "purchase_cb", src: src, code: 0, msg: msg || "", n: usable.length });
    S({ ev: "chain_token", src: src, state: pick.state,
        len: pick.token.length, head: pick.token.slice(0, 6), products: pick.products });

    if (!CFG.followup) {
        cbPhase = "done";
        stopWatch();
        return;
    }
    // 统一语义后：0=已购 1=已取消 2=待处理。待处理(2) 也算成交，交给 Python 判。
    if (Number(pick.state) === 1) {
        cbPhase = "done";
        stopWatch();
        emitTagged("followup", "skip", { why: "purchase_state=1(canceled)" });
        return;
    }
    // 首单成交记录进基线，切换到 followup 阶段等第二步成交回执
    _recordBaseline(usable);
    cbPhase = "followup";
    followupStarted = true;
    stopWatch();
    queryForFollowup(pick.token, CFG.followup);
}

// ---------- 通道 2：广播 / ProxyBillingActivity ----------
function intentRows(intent) {
    var rows = [];
    try {
        var ex = intent.getExtras();
        if (!ex) return rows;
        try { ex.setClassLoader(ctx.getClassLoader()); } catch (e) {}
        // 单条
        try {
            var one = ex.getString("INAPP_PURCHASE_DATA");
            if (one) { var r1 = rowFromJson(one); if (r1) rows.push(r1); }
        } catch (e) {}
        // 批量
        try {
            var many = ex.getStringArrayList("INAPP_PURCHASE_DATA_LIST");
            if (many) {
                for (var i = 0; i < many.size(); i++) {
                    var r2 = rowFromJson(many.get(i));
                    if (r2) rows.push(r2);
                }
            }
        } catch (e) {}
    } catch (e) { S({ ev: "intent_err", m: brief(e, 160) }); }
    return rows;
}

function hookBroadcast() {
    // BillingBroadcastManager 在这个 9.1.0 模块里被 R8 混淆成了 zz* 类，
    // 没有稳定的类名可挂。这里只做尽力而为：能挂就挂，挂不上不报错 ——
    // 真正的兜底是 AIDL 轮询（它不依赖任何监听器）。
    var names = [
        "com.android.billingclient.api.BillingBroadcastManager$BillingBroadcastReceiver",
        "com.android.billingclient.api.BillingBroadcastManager$BillingBroadcastReceiverImpl"
    ];
    for (var i = 0; i < names.length; i++) {
        (function (cls) {
            var ok = withLoader(LOADER, function () {
                try {
                    var C = Java.use(cls);
                    C.onReceive.overload("android.content.Context", "android.content.Intent")
                        .implementation = function (c2, intent) {
                            try {
                                var rows = intentRows(intent);
                                if (rows.length) {
                                    S({ ev: "cb_broadcast", n: rows.length });
                                    deliverPurchase(rows, "broadcast", 0, "");
                                }
                            } catch (e) { S({ ev: "bc_err", m: brief(e, 160) }); }
                            return this.onReceive(c2, intent);
                        };
                    return true;
                } catch (e) { return false; }
            });
            if (ok) S({ ev: "hook_ok", what: "broadcast_receiver" });
        })(names[i]);
    }
}

function hookProxyActivity() {
    // 这个模块的 ProxyBillingActivity 是动态加载进来的，没人声明它，
    // 系统起不了它 —— 但仍然挂上：万一 Play 侧回跳到 Activity 就是这里。
    var names = [
        "com.android.billingclient.api.ProxyBillingActivity",
        "com.android.billingclient.api.ProxyBillingActivityV2"
    ];
    for (var i = 0; i < names.length; i++) {
        (function (cls) {
            var ok = withLoader(LOADER, function () {
                try {
                    var C = Java.use(cls);
                    C.onActivityResult.overload("int", "int", "android.content.Intent").implementation =
                        function (req, res, intent) {
                            try {
                                var rows = intentRows(intent);
                                if (rows.length) {
                                    S({ ev: "cb_activity", n: rows.length });
                                    deliverPurchase(rows, "activity", 0, "");
                                }
                            } catch (e) { S({ ev: "pa_err", m: brief(e, 160) }); }
                            return this.onActivityResult(req, res, intent);
                        };
                    return true;
                } catch (e) { return false; }
            });
            if (ok) S({ ev: "hook_ok", what: cls });
        })(names[i]);
    }
}

// ---------- 通道 3：AIDL getPurchases(4) ----------
// 必须跑在独立线程上。transact() 是同步 binder 调用，在主线程执行会把主线程
// 卡住，而 queryProductDetailsAsync / onPurchasesUpdated / 广播 全部要靠主线程
// Looper 派发 —— 一旦主线程被占，回调永远排不上队，表现就是"发出了但没回调"。
var aidlThread = null, aidlHandler = null;
var lastAidlErr = "";
var lastAidlSig = "";

function aidlFetch() {
    if (!aidlBinder) return null;
    var data = null, reply = null;
    try {
        var Parcel = Java.use("android.os.Parcel");
        data = Parcel.obtain();
        reply = Parcel.obtain();
        data.writeInterfaceToken("com.android.vending.billing.IInAppBillingService");
        data.writeInt(3);                              // apiVersion
        data.writeString(String(ctx.getPackageName()));
        data.writeString("subs");
        data.writeString(null);                        // continuationToken
        var ok = aidlBinder.transact(4, data, reply, 0);
        if (!ok) return null;
        reply.readInt();                               // exception code
        var code = reply.readInt();                    // resultCode
        // readBundle 只接受 ClassLoader（传 Class 会抛 "argument types do not match"）
        var bundle = null;
        try {
            bundle = reply.readBundle(ctx.getClassLoader());
        } catch (eOvl) {
            try { bundle = reply.readBundle(); }
            catch (e0) { S({ ev: "aidl_rb_err", m: brief(e0, 160) }); return null; }
        }
        if (!bundle) { S({ ev: "aidl_nobundle", code: code }); return []; }        try { bundle.setClassLoader(ctx.getClassLoader()); } catch (e) {}
        var out = [];
        try {
            var list = bundle.getStringArrayList("INAPP_PURCHASE_DATA_LIST");
            if (list) {
                for (var i = 0; i < list.size(); i++) {
                    var r = rowFromJson(list.get(i));
                    if (r) out.push(r);
                }
            }
        } catch (e) {}
        try {
            var one = bundle.getString("INAPP_PURCHASE_DATA");
            if (one) { var r1 = rowFromJson(one); if (r1) out.push(r1); }
        } catch (e) {}
        // 轮询每 1s 一次，同样的空结果只报一次，避免刷屏
        var sig = code + ":" + out.length;
        if (sig !== lastAidlSig) {
            lastAidlSig = sig;
            if (out.length === 0) S({ ev: "aidl_empty", code: code });
            else S({ ev: "aidl_rows", code: code, n: out.length });
        }
        return out;
    } catch (e) {
        var em = brief(e, 200);
        if (em !== lastAidlErr) {          // 同样的错只报一次，避免轮询刷屏
            lastAidlErr = em;
            S({ ev: "aidl_err", m: em });
        }
        return null;
    } finally {
        try { if (data) data.recycle(); } catch (e) {}
        try { if (reply) reply.recycle(); } catch (e) {}
    }
}

function startAidl() {
    if (aidlConn || aidlThread) return;
    Java.perform(function () {
        try {
            // 独立线程 + 自带 Looper：binder 阻塞和回调派发都不占主线程
            var Thread = Java.use("java.lang.Thread");
            var Runnable = Java.use("java.lang.Runnable");
            var R = Java.registerClass({
                name: "g1.AT" + Date.now(),
                implements: [Runnable],
                methods: {
                    run: function () {
                        try {
                            Java.perform(function () { doAidlBind(); });
                        } catch (e) {
                            S({ ev: "aidl_thread_err", m: brief(e, 200) });
                        }
                    }
                }
            });
            aidlThread = Thread.$new(R.$new(), "g1-aidl");
            aidlThread.setDaemon(true);
            aidlThread.start();
            S({ ev: "aidl_thread_started" });
        } catch (e) {
            S({ ev: "aidl_thread_err", m: brief(e, 200) });
            // 退而求其次：主线程 bind（bindService 本身是异步的，不阻塞）
            doAidlBind();
        }
    });
}

function doAidlBind() {
    try {
        var ServiceConnection = Java.use("android.content.ServiceConnection");
        var C = Java.registerClass({
            name: "g1.AC" + Date.now(),
            implements: [ServiceConnection],
            methods: {
                onServiceConnected: function (name, binder) {
                    // binder 是 hook 参数里的借用包装对象，不 retain 会在回调返回后
                    // 被回收，之后再 transact 就报 "Wrapper is disposed"。
                    try {
                        aidlBinder = Java.retain(binder);
                    } catch (e) {
                        aidlBinder = binder;
                        S({ ev: "aidl_retain_warn", m: brief(e, 160) });
                    }
                    S({ ev: "aidl_conn" });
                    var rows = aidlFetch();
                    if (rows) {
                        _recordBaseline(rows);
                        baselineReady = true;
                        S({ ev: "aidl_baseline", n: baselineTokens.length });
                    }
                },
                onServiceDisconnected: function (name) {
                    aidlBinder = null;
                    S({ ev: "aidl_disc" });
                },
                onNullBinding: function (name) { S({ ev: "aidl_null" }); },
                onBindingDied: function (name) { aidlBinder = null; S({ ev: "aidl_died" }); }
            }
        });
        aidlConn = C.$new();
        var Intent = Java.use("android.content.Intent");
        var it = Intent.$new("com.android.vending.billing.InAppBillingService.BIND");
        it.setPackage("com.android.vending");
        var bound = ctx.bindService(it, aidlConn, 1);   // BIND_AUTO_CREATE
        S({ ev: "aidl_bind", ok: bound });
    } catch (e) {
        S({ ev: "aidl_bind_err", m: brief(e, 200) });
    }
}

function aidlPoll() {
    if (cbPhase === "done") return;
    Java.perform(function () {
        if (cbPhase === "done") return;
        if (!aidlBinder) {
            // binder 丢过（进程重启 / 绑定失效）就重连一次
            if (!aidlConn) { S({ ev: "aidl_relink" }); startAidl(); }
            return;
        }
        var rows = aidlFetch();
        if (!rows || !rows.length) return;
        deliverPurchase(rows, "aidl", 0, "");
    });
}

// 回调窗口：拉起收银台后开始跑，收到成交或超时即停
function startWatch() {
    S({ ev: "watch_start", phase: cbPhase });
    if (!hooksInstalled) {
        hooksInstalled = true;
        hookBroadcast();
        hookProxyActivity();
    }
    if (watchTimer !== null) return;
    watchTimer = setInterval(aidlPoll, 400);
}

function stopWatch() {
    if (watchTimer !== null) {
        clearInterval(watchTimer);
        watchTimer = null;
    }
}

// ============================================================ 构造并拉起收银台
function tryLaunch() {
    doLaunch(CFG.flow, CFG.oldPurchaseToken, CFG.globalUpdateMode, "initial");
}

function emitTagged(tag, base, payload) {
    payload.ev = (tag === "followup") ? ("chain_" + base) : base;
    S(payload);
}

// 回调里重新查一次目标 SKU，拿到 ProductDetails 后立刻发起，全程不经过 Python。
// 首单那次查询的 PD_CACHE 不能用：替换必须基于回调之后的新目录结果。
function queryForFollowup(token, fu) {
    var t0 = Date.now();
    emitTagged("followup", "query_sent", { product: fu.product });
    try {
        querySubs([fu.product], "g1.CQ", function (br, res) {
            onFollowupProducts(br, res, token, fu, t0);
        });
    } catch (e) {
        emitTagged("followup", "err", { m: "query: " + brief(e, 200) });
    }
}

function onFollowupProducts(br, res, token, fu, t0) {
    var latency = Date.now() - t0;
    try {
        var list = null;
        try {
            list = res.getProductDetailsList();
        } catch (e) {
            list = res;
        }
        var n = list ? list.size() : 0;
        emitTagged("followup", "query_done", {
            code: br.getResponseCode(), n: n, ms: latency
        });
        if (br.getResponseCode() !== 0 || n === 0) {
            emitTagged("followup", "err", { m: "query returned nothing" });
            return;
        }
        for (var i = 0; i < n; i++) {
            var pd = list.get(i);
            PD_CACHE[String(pd.getProductId())] = pd;
        }
    } catch (e) {
        emitTagged("followup", "err", { m: "query result: " + brief(e, 200) });
        return;
    }

    var flow2 = [{ product: fu.product }];
    if (fu.basePlanId !== undefined) flow2[0].basePlanId = fu.basePlanId;
    if (fu.offerId !== undefined) flow2[0].offerId = fu.offerId;
    if (fu.micros !== undefined) flow2[0].micros = fu.micros;
    if (fu.noToken !== undefined) flow2[0].noToken = fu.noToken;
    // 旧 API 的 mode 6（setReplaceSkusProrationMode）就是「预约变更、今天 0 元」；
    // 全局 SubscriptionUpdateParams 上同一语义是 5 = DEFERRED。
    var mode2 = (fu.mode === undefined) ? 5 : parseInt(fu.mode, 10);
    emitTagged("followup", "begin", {
        product: fu.product, mode: mode2, ms_since_cb: latency
    });
    doLaunch(flow2, token, mode2, "followup");
}

function doLaunch(flow, oldToken, globalMode, tag) {
    try {
        var params = withLoader(LOADER, function () {
            var BFP = Java.use("com.android.billingclient.api.BillingFlowParams");
            var PDP = Java.use("com.android.billingclient.api.BillingFlowParams$ProductDetailsParams");
            var PD = Java.use("com.android.billingclient.api.ProductDetails");
            var SOD = Java.use("com.android.billingclient.api.ProductDetails$SubscriptionOfferDetails");

            var list = Java.use("java.util.ArrayList").$new();

            for (var i = 0; i < flow.length; i++) {
                var item = flow[i];
                var pd = PD_CACHE[item.product];
                if (!pd) {
                    emitTagged(tag, "launch_err", { m: "没查到商品 " + item.product });
                    return null;
                }

                var pb = PDP.newBuilder().setProductDetails(pd);

                // KEEP_EXISTING / 替换场景下服务端不接受 offerToken，必须跳过
                var keepExisting = item.replace && parseInt(item.replace.mode, 10) === 6;
                var skipToken = keepExisting || item.noToken === true;

                var token = skipToken ? "" : (item.offerToken || "");
                if (!token && !skipToken) {
                    var offs = pd.getSubscriptionOfferDetails();
                    if (offs && offs.size() > 0) {
                        var pick = -1;
                        if (item.offerId !== undefined || item.basePlanId !== undefined
                            || item.micros !== undefined) {
                            for (var k = 0; k < offs.size(); k++) {
                                var oo = Java.cast(offs.get(k), SOD);
                                var oid = String(oo.getOfferId() || "");
                                var bid = String(oo.getBasePlanId() || "");
                                if (item.offerId !== undefined && oid !== String(item.offerId)) continue;
                                if (item.basePlanId !== undefined && bid !== String(item.basePlanId)) continue;
                                if (item.micros !== undefined) {
                                    var ph0 = oo.getPricingPhases().getPricingPhaseList();
                                    var m0 = String(Java.cast(ph0.get(0), Java.use(
                                        "com.android.billingclient.api.ProductDetails$PricingPhase"
                                    )).getPriceAmountMicros());
                                    if (m0 !== String(item.micros)) continue;
                                }
                                pick = k;
                                break;
                            }
                            if (pick < 0) {
                                emitTagged(tag, "launch_err", {
                                    m: "商品 " + item.product + " 没有匹配的 offer："
                                       + JSON.stringify(item)
                                });
                                return null;
                            }
                        } else {
                            pick = 0;
                        }
                        var chosen = Java.cast(offs.get(pick), SOD);
                        token = String(chosen.getOfferToken());
                        S({ ev: "offer_selected", tag: tag, product: item.product,
                            offerId: String(chosen.getOfferId() || ""),
                            basePlanId: String(chosen.getBasePlanId() || "") });
                    }
                }
                if (token) pb = pb.setOfferToken(token);

                // per-product 替换语义（仅 9.x 有；没有就退回全局）
                if (item.replace && HAS_PER_PRODUCT) {
                    try {
                        var RPP = Java.use("com.android.billingclient.api.BillingFlowParams$ProductDetailsParams$SubscriptionProductReplacementParams");
                        var rp = RPP.newBuilder()
                            .setOldProductId(String(item.replace.oldProductId))
                            .setReplacementMode(parseInt(item.replace.mode, 10))
                            .build();
                        pb = pb.setSubscriptionProductReplacementParams(rp);
                        S({ ev: "per_product_param", tag: tag,
                            product: item.product,
                            oldProductId: item.replace.oldProductId,
                            mode: item.replace.mode });
                    } catch (e) {
                        S({ ev: "pp_param_warn", tag: tag, m: brief(e, 160) });
                    }
                }
                list.add(pb.build());
            }
            if (list.size() === 0) return null;

            var fb = BFP.newBuilder().setProductDetailsParamsList(list);

            // 全局旧 token（替换必须有）
            if (oldToken) {
                var SUP = Java.use("com.android.billingclient.api.BillingFlowParams$SubscriptionUpdateParams");
                var sb = SUP.newBuilder().setOldPurchaseToken(String(oldToken));
                var modeSet = false;
                if (globalMode >= 0) {
                    try {
                        sb = sb.setSubscriptionReplacementMode(globalMode);
                        modeSet = true;
                    } catch (e) {
                        // 6.x 以前只有旧名字
                        try {
                            sb = sb.setReplaceProrationMode(globalMode);
                            modeSet = true;
                        } catch (e2) {
                            S({ ev: "mode_warn", m: brief(e2, 160) });
                        }
                    }
                }
                fb = fb.setSubscriptionUpdateParams(sb.build());
                S({
                    ev: "global_update",
                    tag: tag,
                    mode: globalMode,
                    mode_set: modeSet,
                    tokenHead: String(oldToken).slice(0, 6),
                    tokenLen: String(oldToken).length
                });
            }
            return fb.build();
        });

        if (!params) { emitTagged(tag, "no_flow_params", {}); return; }

        // 必须在主线程调 launchBillingFlow
        Java.classFactory.loader = null;
        var Handler = Java.use("android.os.Handler");
        var Looper = Java.use("android.os.Looper");
        var Runnable = Java.use("java.lang.Runnable");
        Java.classFactory.loader = LOADER;

        var R = Java.registerClass({
            name: "g1.R" + Date.now(),
            implements: [Runnable],
            methods: {
                run: function () {
                    var act = getActivity();
                    S({ ev: "activity", tag: tag,
                        a: act ? String(act.getClass().getName()) : "null" });
                    if (!act) { emitTagged(tag, "no_activity", {}); return; }
                    try {
                        var Activity = Java.use("android.app.Activity");
                        var r = bc.launchBillingFlow(Java.cast(act, Activity), params);
                        emitTagged(tag, "launched", {
                            code: r.getResponseCode(),
                            msg: String(r.getDebugMessage() || "")
                        });
                    } catch (e) {
                        emitTagged(tag, "launch_err", { m: brief(e, 300) });
                    }
                }
            }
        });
        Handler.$new(Looper.getMainLooper()).post(R.$new());
        S({ ev: "launch_posted", tag: tag });
        if (tag === "initial" || tag === "followup") startWatch();
    } catch (e) {
        emitTagged(tag, "launch_outer_err", { m: brief(e, 300) });
    }
}

setInterval(function () {}, 1000);   // 保持脚本存活
