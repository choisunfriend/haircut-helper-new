(function () {
  "use strict";

  var _0x1823bd = window;
  if (_0x1823bd.AGENT_LINK && _0x1823bd.AGENT_LINK.on === false) {
    return;
  }
  var _0x41b562 = _0x1823bd.AGENT_LINK || {};
  var _0x2ce6ba;
  try {
    _0x2ce6ba = new URLSearchParams(location.search);
  } catch (_0x46a5c8) {
    return;
  }
  if (_0x2ce6ba.get("from") !== "agent") {
    return;
  }
  var _0x397f5f = /^[A-Za-z0-9_-]{1,80}$/;
  function _0x22ed3d(_0x399163) {
    return String(_0x399163 || "")
      .split(",")
      .map(function (_0x100d32) {
        return _0x100d32.trim();
      })
      .filter(function (_0x15ef7d) {
        return _0x397f5f.test(_0x15ef7d);
      })
      .slice(0, 3);
  }
  var _0x5f175d = _0x22ed3d(
    _0x2ce6ba.get("outfits") || _0x2ce6ba.get("product"),
  );
  var _0x4a12b7 = _0x22ed3d(_0x2ce6ba.get("hair") || _0x2ce6ba.get("style"));
  var _0x1d4af1 = {
    id: String(_0x2ce6ba.get("tryon") || ""),
    mt: String(_0x2ce6ba.get("mt") || ""),
    dt: String(_0x2ce6ba.get("dt") || ""),
  };
  if (
    !/^tj_[a-f0-9]{32}$/.test(_0x1d4af1.id) ||
    !/^[a-f0-9]{32}$/.test(_0x1d4af1.mt) ||
    !/^(glasses|tv|chat)$/.test(_0x1d4af1.dt)
  ) {
    _0x1d4af1 = null;
  }
  try {
    [
      "from",
      "tryon",
      "mt",
      "dt",
      "outfits",
      "hair",
      "product",
      "salon",
      "style",
    ].forEach(function (_0x40bf6e) {
      _0x2ce6ba.delete(_0x40bf6e);
    });
    var _0x554bbc = _0x2ce6ba.toString();
    history.replaceState(
      history.state,
      "",
      location.pathname + (_0x554bbc ? "?" + _0x554bbc : "") + location.hash,
    );
  } catch (_0x3312c5) {}
  if (!_0x5f175d.length && !_0x4a12b7.length) {
    _0x1823bd.__agentNoCam = false;
    _0x3c66ca(false);
    return;
  }
  function _0x6c4e4b() {
    try {
      return typeof uiLang !== "undefined" && uiLang === "en";
    } catch (_0xbdc3f3) {
      return false;
    }
  }
  function _0x7190c1(_0x1ac47d, _0x5f3522) {
    if (_0x6c4e4b()) {
      return _0x5f3522;
    } else {
      return _0x1ac47d;
    }
  }
  function _0x1dc40e(_0x2f5f3a) {
    try {
      if (typeof bodyToast === "function") {
        return bodyToast(_0x2f5f3a);
      }
      if (typeof showToast === "function") {
        return showToast(_0x2f5f3a);
      }
    } catch (_0x551934) {}
  }
  function _0x20fff1() {
    try {
      return new URL(BODY_SHOP.assetBase || BODY_SHOP.pageUrl, location.href)
        .origin;
    } catch (_0x3ee20a) {
      return "";
    }
  }
  function _0x823f19() {
    return (
      typeof applyShopPick === "function" &&
      typeof STYLES !== "undefined" &&
      typeof STYLE_SPECS !== "undefined" &&
      typeof state !== "undefined" &&
      typeof applyStyleSpecAndRender === "function" &&
      typeof navTo === "function"
    );
  }
  function _0x43a6e2(_0x183fb5) {
    var _0x358ea5 = Date.now();
    (function _0x5809df() {
      if (_0x823f19()) {
        return setTimeout(_0x183fb5, 400);
      }
      if (Date.now() - _0x358ea5 < 30000) {
        return setTimeout(_0x5809df, 200);
      }
      console.warn("[에이전트 링크] 앱 준비가 늦어 입혀 보기를 건너뜁니다");
      _0x3c66ca(false);
    })();
  }
  function _0x3c66ca(_0x1db4a7) {
    try {
      if (_0x1823bd.AGENT_VEIL) {
        _0x1823bd.AGENT_VEIL[_0x1db4a7 ? "show" : "hide"]();
      }
    } catch (_0x2fb59d) {}
  }
  async function _0x35139f() {
    var _0x3ec849 = 0;
    for (var _0x3b3553 = 0; _0x3b3553 < _0x5f175d.length; _0x3b3553++) {
      try {
        if (await applyShopPick(_0x5f175d[_0x3b3553])) {
          _0x3ec849++;
        }
      } catch (_0x1a0261) {
        console.warn(
          "[에이전트 링크] 옷 입히기 실패",
          _0x5f175d[_0x3b3553],
          _0x1a0261,
        );
      }
    }
    return _0x3ec849;
  }
  async function _0x4136e7(_0x5439e9) {
    var _0x56ab32 = _0x20fff1();
    if (!_0x56ab32) {
      throw new Error("no shop origin");
    }
    var _0x4f08c4 = await fetch(
      _0x56ab32 + "/api/salons/styles/" + encodeURIComponent(_0x5439e9),
      {
        cache: "no-store",
      },
    );
    var _0x24d858 = await _0x4f08c4.json();
    var _0x57d36d = _0x24d858 && _0x24d858.success && _0x24d858.style;
    if (
      !_0x57d36d ||
      !_0x57d36d.spec ||
      typeof _0x57d36d.spec !== "object" ||
      !_0x57d36d.spec.cut
    ) {
      throw new Error("style not found");
    }
    var _0x598678 = JSON.parse(JSON.stringify(_0x57d36d.spec));
    if (
      _0x598678.color !== undefined &&
      !/^#[0-9A-Fa-f]{6}$/.test(String(_0x598678.color))
    ) {
      delete _0x598678.color;
    }
    var _0x1015fc =
      _0x57d36d.salon && typeof _0x57d36d.salon.name === "string"
        ? _0x57d36d.salon.name.slice(0, 80)
        : "";
    var _0x551b76 = String(
      _0x57d36d.name ||
        _0x598678.name ||
        _0x7190c1("미용실 스타일", "Salon style"),
    ).slice(0, 80);
    _0x598678.name = _0x1015fc ? _0x1015fc + " · " + _0x551b76 : _0x551b76;
    var _0x997eda = "salon_" + _0x5439e9.replace(/-/g, "_");
    STYLE_SPECS[_0x997eda] = _0x598678;
    try {
      var _0x14e72f = typeof _0x598678.base === "string" ? _0x598678.base : "";
      if (typeof STYLE_TUNES !== "undefined") {
        if (
          _0x14e72f &&
          Object.prototype.hasOwnProperty.call(STYLE_TUNES, _0x14e72f)
        ) {
          STYLE_TUNES[_0x997eda] = STYLE_TUNES[_0x14e72f];
        } else {
          delete STYLE_TUNES[_0x997eda];
        }
      }
    } catch (_0x29073e) {}
    var _0x195c14 = {
      id: _0x997eda,
      specId: _0x997eda,
      spec: _0x598678,
      name: _0x551b76,
      tags: _0x1015fc
        ? _0x7190c1("미용실 · ", "Salon · ") + _0x1015fc
        : _0x7190c1("미용실 스타일", "Salon style"),
      isSalon: true,
      colorHex: _0x598678.color || "#6B4A2E",
      length: 50,
      curl:
        _0x598678.perm && typeof _0x598678.perm.curl === "number"
          ? _0x598678.perm.curl
          : 0,
      volume: 50,
    };
    var _0x820a46 = STYLES.findIndex(function (_0x44869c) {
      return _0x44869c && _0x44869c.id === _0x997eda;
    });
    if (_0x820a46 >= 0) {
      STYLES[_0x820a46] = _0x195c14;
    } else {
      STYLES.push(_0x195c14);
    }
    if (typeof buildStyleGrid === "function") {
      buildStyleGrid();
    }
    return {
      key: _0x997eda,
      styleName: _0x551b76,
      st: _0x57d36d,
    };
  }
  function _0x5ad8e9() {
    _0x1823bd.__agentNoCam = false;
  }
  setTimeout(_0x5ad8e9, 60000);
  function _0x3f6fe2() {
    try {
      return (
        !!state.shots &&
        !!Object.keys(state.shots).some(function (_0x15c954) {
          return !!state.shots[_0x15c954];
        })
      );
    } catch (_0x149235) {
      return false;
    }
  }
  function _0x3dcc48() {
    return new Promise(function (_0xe529d3) {
      try {
        var _0x2a47be = indexedDB.open("gyeol-saved-photos", 1);
        _0x2a47be.onupgradeneeded = function () {
          _0x2a47be.result.createObjectStore("shots");
        };
        _0x2a47be.onerror = function () {
          _0xe529d3(null);
        };
        _0x2a47be.onsuccess = function () {
          try {
            var _0x2d94b9 = _0x2a47be.result;
            var _0x2364d0 = _0x2d94b9.transaction("shots", "readonly");
            var _0x518873 = _0x2364d0.objectStore("shots").get("last");
            _0x518873.onsuccess = function () {
              var _0x15f9aa = _0x518873.result;
              _0x2d94b9.close();
              _0xe529d3(
                _0x15f9aa &&
                  _0x15f9aa.shots &&
                  Object.keys(_0x15f9aa.shots).length
                  ? _0x15f9aa
                  : null,
              );
            };
            _0x518873.onerror = function () {
              _0x2d94b9.close();
              _0xe529d3(null);
            };
          } catch (_0x574b54) {
            _0xe529d3(null);
          }
        };
      } catch (_0xcd53bf) {
        _0xe529d3(null);
      }
    });
  }
  function _0x4baf37(_0x50c1ef) {
    return new Promise(function (_0x20df13) {
      setTimeout(_0x20df13, _0x50c1ef);
    });
  }
  async function _0x48dc4e(_0x33022d, _0x1b0988, _0x4f1488) {
    var _0x2c5fa9 = Date.now();
    while (Date.now() - _0x2c5fa9 < _0x1b0988) {
      try {
        if (_0x33022d()) {
          return true;
        }
      } catch (_0x3f6ee6) {}
      await _0x4baf37(_0x4f1488 || 200);
    }
    return false;
  }
  async function _0x1c77c4() {
    if (
      !(await _0x48dc4e(function () {
        return document.getElementById("useSavedBtn");
      }, 8000))
    ) {
      return false;
    }
    document.getElementById("useSavedBtn").click();
    return _0x48dc4e(_0x3f6fe2, 8000);
  }
  var _0xe1987c = null;
  function _0x400888() {
    if (_0xe1987c) {
      return;
    }
    _0xe1987c = document.createElement("div");
    _0xe1987c.id = "agentLinkBanner";
    _0xe1987c.style.cssText =
      "position:fixed;left:12px;right:12px;top:12px;z-index:9998;padding:12px 14px;border-radius:12px;background:rgba(34,28,22,.94);color:#f3eadf;font:600 13px/1.45 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.3);";
    _0xe1987c.textContent = _0x7190c1(
      "추천받은 스타일이 준비됐어요 — 얼굴 사진을 찍고 [다음]을 누르면 입혀 드려요",
      "Your recommended styles are ready — take a face photo and press Next to try them on",
    );
    document.body.appendChild(_0xe1987c);
  }
  function _0x46906d() {
    if (_0xe1987c && _0xe1987c.parentNode) {
      _0xe1987c.parentNode.removeChild(_0xe1987c);
    }
    _0xe1987c = null;
  }
  async function _0x112a95(_0x4b7526) {
    var _0xb3c433 = _0x4b7526.key;
    if (
      _0x4b7526.st &&
      _0x4b7526.st.salon &&
      typeof _0x1823bd.salonBookRemember === "function"
    ) {
      _0x1823bd.salonBookRemember(
        _0x4b7526.st.salon.id,
        _0x4b7526.st.salon.name,
      );
    }
    /* (2026-12-16) 미용실 경로로 넘김 — 지도에서 스타일을 고른 것과 똑같이 35 가 입히고 3D 화면을 연다. */
    if (_0x4b7526.viaSalon) {
      var _ts = performance.now();
      var _salonName =
        _0x4b7526.st && _0x4b7526.st.salon && typeof _0x4b7526.st.salon.name === "string"
          ? _0x4b7526.st.salon.name.slice(0, 80)
          : "";
      var _ok = false;
      try {
        _ok = await SALON_BRIDGE.tryOn(
          _0xb3c433,
          STYLE_SPECS[_0xb3c433],
          _0x4b7526.styleName,
          _salonName,
          { quiet: true },
        );
      } catch (_e3) {
        console.warn("[에이전트 링크] 미용실 경로 입히기 실패", _e3);
      }
      console.log("[에이전트 링크] 미용실 경로로 헤어 " + (_ok ? "입힘 " : "못 입힘 ") + Math.round(performance.now() - _ts) + "ms");
      return _ok;
    }
    /* (2026-12-16) 미용실 경로(35)와 같게 — 조정 화면(adjust)을 거치지 않는다.
       예전엔 navTo("adjust") 가 원본 머리 미리보기(2D 원본 결 · 미니 3D · 섹션 패널)를 먼저 그리고
       120ms 뒤에야 예약 스펙을 걸어서 느렸다. 스펙은 applyStyleSpecAndRender 가 중립 3D 가 없으면
       스스로 만들고 건다. 바로 못 걸렸을 때만 예전처럼 조정 화면으로 넘긴다. */
    selectStyle(_0xb3c433);
    state.pendingSpecId = null;
    state.specAppliedId = null;
    var _t0 = performance.now();
    try {
      applyStyleSpecAndRender(_0xb3c433);
    } catch (_0x2b1496) {
      console.warn("[에이전트 링크] 헤어 스펙 바로 걸기 실패", _0x2b1496);
    }
    var _0x5162e7 = await _0x48dc4e(
      function () {
        return state.specAppliedId === _0xb3c433;
      },
      45000,
      150,
    );
    if (!_0x5162e7) {
      console.warn("[에이전트 링크] 바로 입히지 못해 조정 화면으로 넘깁니다");
      state.pendingSpecId = _0xb3c433;
      try {
        await navTo("adjust");
      } catch (_0x1d93d2) {
        console.warn("[에이전트 링크] 조정 화면 이동 실패", _0x1d93d2);
      }
      _0x5162e7 = await _0x48dc4e(
        function () {
          return state.specAppliedId === _0xb3c433;
        },
        30000,
        150,
      );
    } else {
      console.log(
        "[에이전트 링크] 조정 화면 건너뛰고 헤어 입힘 " +
          Math.round(performance.now() - _t0) +
          "ms",
      );
    }
    if (!_0x5162e7) {
      console.warn(
        "[에이전트 링크] 헤어 입히기가 끝나지 않았습니다 · " +
          state.specAppliedId +
          " / " +
          currentScreen,
      );
    }
    try {
      await navTo("model3d");
    } catch (_0x240c91) {}
    return _0x5162e7;
  }
  async function _0x4b4c7b() {
    if (
      !_0x5f175d.length ||
      typeof BODY_BASE === "undefined" ||
      typeof setBodyGender !== "function"
    ) {
      return;
    }
    var _0x5a18a5 = [];
    try {
      _0x5a18a5 =
        (typeof loadShopCatalog === "function"
          ? await loadShopCatalog()
          : []) || [];
    } catch (_0x1908e7) {}
    var _0x34461c = null;
    for (
      var _0x321a6f = 0;
      _0x321a6f < _0x5f175d.length && !_0x34461c;
      _0x321a6f++
    ) {
      _0x34461c =
        _0x5a18a5.find(function (_0x2f2c51) {
          return _0x2f2c51 && _0x2f2c51.id === _0x5f175d[_0x321a6f];
        }) || null;
    }
    if (!_0x34461c || !_0x34461c.mesh) {
      return;
    }
    var _0x2c1c4e = BODY_BASE.gender;
    var _0x49b9c6 = _0x34461c.mesh[_0x2c1c4e]
      ? _0x2c1c4e
      : _0x34461c.mesh.male
        ? "male"
        : _0x34461c.mesh.female
          ? "female"
          : _0x2c1c4e;
    if (_0x49b9c6 !== _0x2c1c4e) {
      try {
        await setBodyGender(_0x49b9c6);
        console.log("[에이전트 링크] 옷에 맞춰 몸을 " + _0x49b9c6 + " 로 바꿈");
      } catch (_0x12942d) {
        console.warn("[에이전트 링크] 몸 성별 바꾸기 실패", _0x12942d);
      }
    }
  }
  function _0x25bcf5() {
    try {
      return typeof _bodyRig !== "undefined" && !!_bodyRig;
    } catch (_0x6d6c09) {
      return false;
    }
  }
  /* (2026-12-16 diet) 미용실 경로는 스타일 마네킹만 보여 준다 — 사진 가닥은 색·뿌리 자리로만 쓰고 기하는 버린다.
     그래서 사진 가닥의 깊이를 다듬는 단계(깊이 주기 ≈5.6s · 원본 무늬 맞춤 · 이음새 각도)와
     이미 저장된 분석이 가진 포즈 각도 재기를 이 경로에서만 끈다. 3D는 저장하지 않으니 남는 건 메모리뿐 —
     손님이 스타일·촬영 화면으로 가면 플래그를 되돌리고 중립 3D를 버려 제대로 다시 만들게 한다. */
  var _agentDiet = null;
  function _agentDietOn() {
    if (_agentDiet) return;
    _agentDiet = {};
    try { if (typeof LIFT_DEPTH !== "undefined") { _agentDiet.ld = LIFT_DEPTH.on; LIFT_DEPTH.on = false; } } catch (e) {}
    try { if (typeof RAW_STEREO !== "undefined") { _agentDiet.rs = RAW_STEREO.on; RAW_STEREO.on = false; } } catch (e) {}
    try { if (typeof VIEW_SEAM !== "undefined") { _agentDiet.vs = VIEW_SEAM.on; VIEW_SEAM.on = false; } } catch (e) {}
    try { if (typeof SIDE_POSE_YAW !== "undefined") { _agentDiet.sp = SIDE_POSE_YAW.on; SIDE_POSE_YAW.on = false; } } catch (e) {}
    try {
      var _nav = window.navTo;
      if (typeof _nav === "function" && !_nav._agentDiet) {
        window.navTo = function (name) {
          if (_agentDiet && (name === "style" || name === "capture")) _agentDietOff(true);
          return _nav.apply(this, arguments);
        };
        window.navTo._agentDiet = true;
      }
    } catch (e) {}
    console.log("[에이전트 링크] 다이어트 — 깊이 주기·원본 무늬·이음새·포즈 각도 끔(스타일·촬영 화면으로 가면 되돌림)");
  }
  function _agentDietOff(dropNeutral) {
    var d = _agentDiet;
    if (!d) return;
    _agentDiet = null;
    try { if ("ld" in d) LIFT_DEPTH.on = d.ld; } catch (e) {}
    try { if ("rs" in d) RAW_STEREO.on = d.rs; } catch (e) {}
    try { if ("vs" in d) VIEW_SEAM.on = d.vs; } catch (e) {}
    try { if ("sp" in d) SIDE_POSE_YAW.on = d.sp; } catch (e) {}
    if (dropNeutral) {
      try { if (typeof state !== "undefined") state.hair3Dneutral = null; } catch (e) {}
      console.log("[에이전트 링크] 다이어트 해제 — 중립 3D를 버리고 다음에 제대로 다시 만듦");
    }
  }
  window.AGENT_DIET = { on: true, active: function () { return !!_agentDiet; }, off: function () { _agentDietOff(true); } };
  function _0x2ac824(_diet) {
    if (_diet && window.AGENT_DIET.on) _agentDietOn();
    if (_0x41b562.early === false) {
      return;
    }
    try {
      if (
        typeof state !== "undefined" &&
        !state.hair3Dneutral &&
        typeof buildNeutralHair3D === "function" &&
        stylePrepDone === true
      ) {
        console.log("[에이전트 링크] 중립 3D 미리 만들기 시작");
        var _0x449945 = performance.now();
        buildNeutralHair3D(function () {
          console.log(
            "[에이전트 링크] 중립 3D 미리 만들기 끝 " +
              Math.round(performance.now() - _0x449945) +
              "ms",
          );
        });
      }
    } catch (_0x3fe516) {
      console.warn("[에이전트 링크] 중립 3D 미리 만들기 실패", _0x3fe516);
    }
  }
  _0x43a6e2(async function () {
    var _0x59b493 = _0x41b562.early !== false;
    var _0x21d125 = (async function () {
      var _0x412fcf = [];
      for (var _0x696177 = 0; _0x696177 < _0x4a12b7.length; _0x696177++) {
        try {
          _0x412fcf.push(await _0x4136e7(_0x4a12b7[_0x696177]));
        } catch (_0x88cfb6) {
          console.warn(
            "[에이전트 링크] 헤어 받기 실패",
            _0x4a12b7[_0x696177],
            _0x88cfb6,
          );
        }
      }
      return _0x412fcf;
    })();
    if (
      _0x59b493 &&
      _0x5f175d.length &&
      typeof loadShopCatalog === "function"
    ) {
      try {
        loadShopCatalog();
      } catch (_0xcad6a9) {}
    }
    var _0x4323f6 = _0x59b493 ? null : await _0x21d125;
    var _salonPath =
      typeof SALON_BRIDGE !== "undefined" &&
      SALON_BRIDGE.on !== false &&
      typeof SALON_BRIDGE.tryOn === "function";
    var _0x333382 = _0x3f6fe2()
      ? "have"
      : (await _0x3dcc48()) && (await _0x1c77c4())
        ? "saved"
        : "none";
    _0x5ad8e9();
    if (_0x333382 === "none") {
      try {
        if (
          typeof currentScreen !== "undefined" &&
          currentScreen !== "capture"
        ) {
          navTo("capture");
        }
      } catch (_0x5c3f80) {}
      try {
        if (typeof cameraStream === "undefined" || !cameraStream) {
          initCamera();
        }
      } catch (_0x2e2e5d) {}
      _0x3c66ca(false);
      _0x400888();
      var _0x257294 = await _0x48dc4e(
        function () {
          return _0x3f6fe2() && currentScreen !== "capture";
        },
        1800000,
        300,
      );
      _0x46906d();
      if (!_0x257294) {
        return;
      }
      _0x3c66ca(true);
      var _0x35c49f = await _0x48dc4e(
        function () {
          return stylePrepDone === true;
        },
        300000,
        300,
      );
      if (!_0x35c49f) {
        _0x3c66ca(false);
        return;
      }
    } else {
      _0x1dc40e(
        _0x333382 === "saved"
          ? _0x7190c1(
              "저장된 사진으로 추천 스타일을 입혀 볼게요…",
              "Trying the picks on your saved photos…",
            )
          : _0x7190c1(
              "추천받은 스타일을 입혀 볼게요…",
              "Trying on your recommended picks…",
            ),
      );
      /* (2026-12-16) 사진이 있으면 미용실 경로를 탄다 — 스타일 화면(navTo("style"))을 그리지 않고
         사진 분석만 끝내 둔다(이미 끝났으면 바로 지나감). 헤어는 35 SALON_BRIDGE.tryOn 이 입히고,
         옷부터는 다시 이 파일(에이전트 경로)이 입힌다. tryOn 이 없으면 예전처럼 스타일 화면을 거친다. */
      if (_salonPath) {
        var _tp = performance.now();
        /* (2026-12-16b) 사진 지문을 먼저 기록 — 05 PHOTO_CHANGE 는 촬영 화면을 처음 떠날 때 지문이 없으면
           "사진이 바뀜"으로 보고 분석·중립 3D·입힌 스타일을 전부 비운다. 스타일 화면을 안 거치니 그 순간이
           헤어를 다 입힌 뒤(model3d 로 갈 때)가 돼서 중립 3D(12초)와 헤어를 한 번 더 만들었다.
           navTo('style') 가 하던 대로 분석 전에 지문을 남긴다(아직 만든 게 없어 비울 것도 없음). */
        try {
          if (typeof PHOTO_CHANGE !== "undefined" && typeof PHOTO_CHANGE._beforeNav === "function") {
            await PHOTO_CHANGE._beforeNav("style");
          }
        } catch (_e0) {}
        try {
          if (stylePrepDone !== true && typeof PREP_EARLY !== "undefined" && PREP_EARLY.p) {
            await PREP_EARLY.p;
          }
        } catch (_e1) {}
        try {
          if (stylePrepDone !== true && typeof runStyleAnalysisPipeline === "function") {
            await runStyleAnalysisPipeline();
          }
        } catch (_e2) {
          console.warn("[에이전트 링크] 사진 분석 실패", _e2);
        }
        if (stylePrepDone !== true) {
          _salonPath = false;
        } else {
          console.log("[에이전트 링크] 사진 분석 준비 " + Math.round(performance.now() - _tp) + "ms (스타일 화면 안 거침)");
        }
      }
      if (!_salonPath) {
        try {
          await navTo("style");
        } catch (_0x3ebf1c) {
          console.warn("[에이전트 링크] 사진 분석 실패", _0x3ebf1c);
        }
      }
    }
    if (_salonPath && _0x333382 !== "none") {
      // 미용실 경로 — 3D 중립 머리는 tryOn(applyStyleSpecAndRender)이 필요하면 스스로 만든다
      // 헤어·옷을 받는 동안 중립 3D 를 미리 시작(한 번만 돌고, tryOn 은 끝나길 기다렸다가 입힘)
      _0x2ac824(true);   // (2026-12-16 diet) 미용실 경로만 가벼운 중립 3D
      var _hits = await Promise.all([_0x21d125, _0x4b4c7b()]);
      _0x4323f6 = _hits[0];
      _0x4323f6.forEach(function (h) { h.viaSalon = true; });
    } else if (_0x59b493) {
      _0x2ac824();
      var _0x146ecf = await Promise.all([_0x21d125, _0x4b4c7b()]);
      _0x4323f6 = _0x146ecf[0];
    } else {
      await _0x4b4c7b();
    }
    if (_0x4a12b7.length && !_0x4323f6.length) {
      _0x1dc40e(
        _0x7190c1(
          "헤어스타일을 불러오지 못했어요",
          "Couldn't load the hairstyle",
        ),
      );
    }
    var _0x19b229 = null;
    var _0x4f1877 = !_0x4323f6.length;
    if (_0x4323f6.length && (await _0x112a95(_0x4323f6[0]))) {
      _0x19b229 = _0x4323f6[0].styleName;
      _0x4f1877 = true;
    }
    var _0x44be85 = 0;
    if (!_0x4f1877) {
      _0x3c66ca(false);
    }
    if (_0x5f175d.length) {
      if (_0x4f1877) {
        try {
          if (currentScreen !== "model3d") {
            navTo("model3d");
          }
        } catch (_0x1e9be9) {}
      }
      if (await _0x48dc4e(_0x25bcf5, _0x4f1877 ? 60000 : 600000, 300)) {
        await _0x4baf37(300);
        _0x44be85 = await _0x35139f();
      } else {
        console.warn(
          "[에이전트 링크] 3D 몸이 준비되지 않아 옷을 입히지 못했습니다",
        );
      }
    }
    _0x3c66ca(false);
    var _0x37c1f6 = [];
    if (_0x44be85) {
      _0x37c1f6.push(
        _0x7190c1(
          "옷 " + _0x44be85 + "벌",
          _0x44be85 + " outfit" + (_0x44be85 > 1 ? "s" : ""),
        ),
      );
    }
    if (_0x19b229) {
      _0x37c1f6.push(_0x19b229);
    }
    if (_0x37c1f6.length) {
      _0x1dc40e(
        _0x7190c1(
          _0x37c1f6.join(" + ") + " 입혔어요",
          "Applied " + _0x37c1f6.join(" + "),
        ),
      );
    }
    if (_0x19b229 && _0x4323f6.length > 1) {
      setTimeout(function () {
        _0x1dc40e(
          _0x7190c1(
            "추천 헤어 " +
              (_0x4323f6.length - 1) +
              "개를 스타일 목록에 더 넣어 뒀어요",
            "Added " +
              (_0x4323f6.length - 1) +
              " more recommended hairstyle(s) to the style list",
          ),
        );
      }, 2500);
    }
    if (
      _0x1d4af1 &&
      _0x37c1f6.length &&
      typeof currentScreen !== "undefined" &&
      currentScreen === "model3d" &&
      _0x1823bd.AGENT_RESULT &&
      typeof _0x1823bd.AGENT_RESULT.capture === "function"
    ) {
      await _0x4baf37(1200);
      try {
        await _0x1823bd.AGENT_RESULT.capture(_0x1d4af1);
      } catch (_0x4fac52) {
        console.warn("[에이전트 링크] 결과 올리기 실패", _0x4fac52);
      }
    }
  });
})();
