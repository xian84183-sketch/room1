AFRAME.registerComponent("vr-gaze-teleport", {
  schema: {
    target: { type: "vec3" },
    dur: { type: "number", default: 1200 }
  },

  init: function () {
    var el = this.el;
    el.classList.add("clickable");
    el.setAttribute("data-clickable", "");
    el.addEventListener("click", this.teleport.bind(this));
  },

  teleport: function () {
    var rig = document.querySelector("#rig");
    var data = this.data;
    if (!rig) return;

    rig.removeAttribute("animation");
    rig.setAttribute("animation", {
      property: "position",
      to: data.target.x + " " + data.target.y + " " + data.target.z,
      dur: data.dur,
      easing: "easeInOutQuad"
    });
  }
});

AFRAME.registerComponent("vr-headset-start", {
  schema: {
    x: { type: "number", default: 0 },
    y: { type: "number", default: 1.6 },
    z: { type: "number", default: 8 },
    yaw: { type: "number", default: 0 }
  },

  init: function () {
    var self = this;
    this.el.addEventListener("loaded", function () { self.applyStart(); });
    this.el.addEventListener("enter-vr", function () { self.applyStart(); });
  },

  applyStart: function () {
    var rig = document.querySelector("#rig");
    var cam = document.querySelector("#cam");
    if (!rig) return;

    rig.setAttribute("position", {
      x: this.data.x,
      y: this.data.y,
      z: this.data.z
    });
    rig.setAttribute("rotation", {
      x: 0,
      y: this.data.yaw,
      z: 0
    });

    if (cam) {
      cam.object3D.position.set(0, 0, 0);
      cam.object3D.rotation.set(0, 0, 0);
    }
  }
});

AFRAME.registerComponent("vr-tv-start", {
  schema: {
    screenName: { type: "string", default: "screem" },
    eyeHeight: { type: "number", default: 1.0 },
    maxDistance: { type: "number", default: 8 }
  },

  init: function () {
    this._screenCenter = new THREE.Vector3();
    this._candidate = new THREE.Vector3();
    this._origin = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._ray = new THREE.Raycaster();
    this._ray.far = this.data.maxDistance;
    this.el.addEventListener("model-loaded", this.applyStart.bind(this));
  },

  findScreen: function (root) {
    var target = this.data.screenName;
    var found = null;
    root.traverse(function (obj) {
      if (found || !obj.name) return;
      if (obj.name === target || obj.name.toLowerCase().indexOf(target.toLowerCase()) !== -1) {
        found = obj;
      }
    });
    return found;
  },

  isScreenHit: function (hitObject, screen) {
    var obj = hitObject;
    while (obj) {
      if (obj === screen) return true;
      obj = obj.parent;
    }
    return false;
  },

  choosePoint: function (screen, roomObj) {
    new THREE.Box3().setFromObject(screen).getCenter(this._screenCenter);

    var points = document.querySelectorAll("[smooth-teleport]");
    var best = null;
    var bestScore = Infinity;

    for (var i = 0; i < points.length; i++) {
      var p = points[i].getAttribute("position");
      if (!p) continue;

      this._origin.set(p.x, this.data.eyeHeight, p.z);
      this._dir.subVectors(this._screenCenter, this._origin);
      var dist = this._dir.length();
      if (dist < 1.2 || dist > this.data.maxDistance) continue;
      this._dir.normalize();

      this._ray.set(this._origin, this._dir);
      this._ray.far = dist + 0.2;
      var hits = this._ray.intersectObject(roomObj, true);
      var visible = hits.length && this.isScreenHit(hits[0].object, screen);
      var score = (visible ? 0 : 100) + dist;

      if (score < bestScore) {
        bestScore = score;
        best = { x: p.x, y: this.data.eyeHeight, z: p.z };
      }
    }

    return best || { x: 0.94, y: this.data.eyeHeight, z: 1.7 };
  },

  applyStart: function () {
    var roomObj = this.el.getObject3D("mesh");
    var rig = document.querySelector("#rig");
    var cam = document.querySelector("#cam");
    if (!roomObj || !rig) return;

    var screen = this.findScreen(roomObj);
    if (!screen) return;

    var point = this.choosePoint(screen, roomObj);
    new THREE.Box3().setFromObject(screen).getCenter(this._screenCenter);

    this._dir.subVectors(this._screenCenter, new THREE.Vector3(point.x, point.y, point.z));
    var yaw = THREE.MathUtils.radToDeg(Math.atan2(-this._dir.x, -this._dir.z));

    rig.setAttribute("position", { x: point.x, y: point.y, z: point.z });
    rig.setAttribute("rotation", { x: 0, y: yaw, z: 0 });
    if (cam) {
      cam.object3D.position.set(0, 0, 0);
      cam.object3D.rotation.set(0, 0, 0);
    }
    console.log("[vr-tv-start] start at", point, "yaw", yaw.toFixed(1));
  }
});

AFRAME.registerComponent("mobile-stereo-headset", {
  schema: {
    ipd: { type: "number", default: 0.064 },
    pixelRatio: { type: "number", default: 1 },
    moveSpeed: { type: "number", default: 1.35 },
    buttonText: { type: "string", default: "\u8fdb\u5165 VR \u773c\u955c\u6a21\u5f0f" },
    exitText: { type: "string", default: "\u9000\u51fa" }
  },

  init: function () {
    this.active = false;
    this.leftCamera = new THREE.PerspectiveCamera();
    this.rightCamera = new THREE.PerspectiveCamera();
    this.eyeOffset = new THREE.Vector3();
    this.eyeQuat = new THREE.Quaternion();
    this.originalRender = null;
    this.renderHooked = false;
    this.debugLogged = false;
    this.startButton = null;
    this.exitButton = null;
    this.divider = null;
    this.lensLayer = null;
    this.move = { forward: 0, right: 0 };
    this.holdToMove = false;
    this.keys = {};
    this.camEl = null;
    this._dir = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._delta = new THREE.Vector3();
    this._worldBefore = new THREE.Vector3();
    this._worldAfter = new THREE.Vector3();
    this._localBefore = new THREE.Vector3();
    this._localAfter = new THREE.Vector3();
    this._resize = this.resize.bind(this);
    this._start = this.start.bind(this);
    this._stop = this.stop.bind(this);
    this._keyDown = this.onKeyDown.bind(this);
    this._keyUp = this.onKeyUp.bind(this);
    this._pressStart = this.onPressStart.bind(this);
    this._pressEnd = this.onPressEnd.bind(this);

    this.injectUI();
    this.bindMovement();
    window.addEventListener("resize", this._resize);
    window.addEventListener("orientationchange", this._resize);

    var self = this;
    this.el.addEventListener("render-target-loaded", function () {
      self.resize();
      self.fixCanvas();
    });
    this.el.addEventListener("loaded", function () {
      self.resize();
      self.fixCanvas();
    });
  },

  remove: function () {
    window.removeEventListener("resize", this._resize);
    window.removeEventListener("orientationchange", this._resize);
    if (this.startButton) this.startButton.removeEventListener("click", this._start);
    if (this.exitButton) this.exitButton.removeEventListener("click", this._stop);
    window.removeEventListener("keydown", this._keyDown);
    window.removeEventListener("keyup", this._keyUp);
    window.removeEventListener("mouseup", this._pressEnd);
    window.removeEventListener("touchend", this._pressEnd);
    window.removeEventListener("touchcancel", this._pressEnd);
    this.unhookRenderer();
  },

  injectUI: function () {
    if (!document.getElementById("mobileStereoHeadsetCSS")) {
      var css = document.createElement("style");
      css.id = "mobileStereoHeadsetCSS";
      css.textContent = [
        "html,body{width:100%;height:100%;margin:0;overflow:hidden;background:#000;overscroll-behavior:none;}",
        "body.vr-stereo-active{position:fixed;inset:0;width:100vw;height:100vh;touch-action:none;-webkit-user-select:none;user-select:none;}",
        ".vr-start-panel{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:linear-gradient(180deg,rgba(7,12,18,.72),rgba(7,12,18,.35));font-family:Arial,'Microsoft YaHei',sans-serif;color:#fff;text-align:center;}",
        ".vr-start-box{max-width:360px;}",
        ".vr-start-box h1{margin:0 0 12px;font-size:22px;font-weight:700;letter-spacing:0;}",
        ".vr-start-box p{margin:0 0 18px;font-size:14px;line-height:1.55;color:rgba(255,255,255,.82);}",
        ".vr-start-box button,.vr-exit-button{border:0;border-radius:8px;background:#0d8f6f;color:#fff;font-size:16px;font-weight:700;padding:13px 18px;-webkit-tap-highlight-color:transparent;}",
        ".vr-start-box small{display:block;margin-top:12px;font-size:12px;line-height:1.45;color:rgba(255,255,255,.66);}",
        ".vr-exit-button{position:fixed;top:calc(10px + env(safe-area-inset-top));right:calc(10px + env(safe-area-inset-right));z-index:10002;padding:8px 11px;font-size:13px;background:rgba(0,0,0,.5);}",
        ".vr-lens-divider{display:none!important;}",
        ".vr-lens-layer{position:fixed;inset:0;z-index:10001;display:none;pointer-events:none;}",
        ".vr-stereo-active .vr-lens-layer{display:block;}",
        ".vr-lens-svg{position:absolute;inset:0;width:100%;height:100%;display:block;}",
        ".vr-lens-shade{fill:#000;fill-rule:evenodd;}",
        ".vr-lens-rim{fill:none;stroke:rgba(255,255,255,.16);stroke-width:2.2;vector-effect:non-scaling-stroke;}",
        ".vr-lens-shadow{fill:none;stroke:rgba(0,0,0,.55);stroke-width:18;vector-effect:non-scaling-stroke;}",
        ".vr-stereo-active .a-enter-vr,.vr-stereo-active .a-enter-ar{display:none!important;}",
        "@media (orientation:portrait){.vr-start-box h1{font-size:20px}.vr-start-box p:after{content:' \\8bf7\\6a2a\\653e\\624b\\673a\\540e\\518d\\653e\\5165\\773c\\955c\\3002';font-weight:700;color:#fff;}}"
      ].join("");
      document.head.appendChild(css);
    }

    var panel = document.createElement("div");
    panel.className = "vr-start-panel";
    panel.innerHTML = [
      "<div class=\"vr-start-box\">",
      "<h1>VR \u773c\u955c\u6a21\u5f0f</h1>",
      "<p>\u6a2a\u653e\u624b\u673a\uff0c\u5141\u8bb8\u8fd0\u52a8\u4e0e\u65b9\u5411\u8bbf\u95ee\u540e\u653e\u5165\u773c\u955c\u3002\u51c6\u661f\u5bf9\u51c6\u4f20\u9001\u70b9\u6216\u53ef\u4ea4\u4e92\u7269\u4f53\uff0c\u505c\u7559\u5373\u53ef\u89e6\u53d1\u3002</p>",
      "<button type=\"button\"></button>",
      "<small>\u5df2\u9488\u5bf9 iOS Safari \u4f7f\u7528\u7f51\u9875\u5185\u53cc\u955c\u5206\u5c4f\u6e32\u67d3\uff0c\u4e0d\u4f9d\u8d56 WebXR \u652f\u6301\u3002</small>",
      "</div>"
    ].join("");
    document.body.appendChild(panel);
    this.panel = panel;
    this.startButton = panel.querySelector("button");
    this.startButton.textContent = this.data.buttonText;
    this.startButton.addEventListener("click", this._start);

    var exit = document.createElement("button");
    exit.type = "button";
    exit.className = "vr-exit-button";
    exit.textContent = this.data.exitText;
    exit.style.display = "none";
    document.body.appendChild(exit);
    this.exitButton = exit;
    this.exitButton.addEventListener("click", this._stop);

    var divider = document.createElement("div");
    divider.className = "vr-lens-divider";
    document.body.appendChild(divider);
    this.divider = divider;

    var lens = document.createElement("div");
    lens.className = "vr-lens-layer";
    lens.innerHTML = [
      "<svg class=\"vr-lens-svg\" viewBox=\"0 0 1000 500\" preserveAspectRatio=\"none\" aria-hidden=\"true\">",
      "<path class=\"vr-lens-shade\" d=\"M0 0H1000V500H0Z ",
      "M24 132 C122 112 344 112 472 132 C500 198 501 327 468 438 C344 464 128 463 34 438 C1 328 -2 203 24 132Z ",
      "M528 132 C656 112 878 112 976 132 C1002 203 999 328 966 438 C872 463 656 464 532 438 C499 327 500 198 528 132Z\"/>",
      "<path class=\"vr-lens-shadow\" d=\"M24 132 C122 112 344 112 472 132 C500 198 501 327 468 438 C344 464 128 463 34 438 C1 328 -2 203 24 132Z\"/>",
      "<path class=\"vr-lens-shadow\" d=\"M528 132 C656 112 878 112 976 132 C1002 203 999 328 966 438 C872 463 656 464 532 438 C499 327 500 198 528 132Z\"/>",
      "<path class=\"vr-lens-rim\" d=\"M24 132 C122 112 344 112 472 132 C500 198 501 327 468 438 C344 464 128 463 34 438 C1 328 -2 203 24 132Z\"/>",
      "<path class=\"vr-lens-rim\" d=\"M528 132 C656 112 878 112 976 132 C1002 203 999 328 966 438 C872 463 656 464 532 438 C499 327 500 198 528 132Z\"/>",
      "</svg>"
    ].join("");
    document.body.appendChild(lens);
    this.lensLayer = lens;
  },

  bindMovement: function () {
    var self = this;
    window.addEventListener("keydown", this._keyDown);
    window.addEventListener("keyup", this._keyUp);
    window.addEventListener("mouseup", this._pressEnd);
    window.addEventListener("touchend", this._pressEnd);
    window.addEventListener("touchcancel", this._pressEnd);

    function bindCanvas() {
      var canvas = self.el.canvas;
      if (!canvas || canvas._vrMoveBound) return;
      canvas._vrMoveBound = true;
      canvas.addEventListener("mousedown", self._pressStart);
      canvas.addEventListener("touchstart", self._pressStart, { passive: false });
    }

    if (this.el.canvas) bindCanvas();
    this.el.addEventListener("render-target-loaded", bindCanvas);
    this.el.addEventListener("loaded", bindCanvas);
  },

  onKeyDown: function (evt) {
    if (!this.active) return;
    this.keys[evt.code || evt.key] = true;
  },

  onKeyUp: function (evt) {
    this.keys[evt.code || evt.key] = false;
  },

  onPressStart: function (evt) {
    if (!this.active) return;
    if (evt.target && evt.target.closest && evt.target.closest(".vr-exit-button")) return;
    if (evt.cancelable) evt.preventDefault();
    this.holdToMove = true;
  },

  onPressEnd: function () {
    this.holdToMove = false;
  },

  requestMotionPermission: function () {
    var DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === "function") {
      return DOE.requestPermission().catch(function () { return "denied"; });
    }
    return Promise.resolve("granted");
  },

  requestFullscreen: function () {
    var el = document.documentElement;
    var fn = el.requestFullscreen || el.webkitRequestFullscreen;
    if (fn) {
      try { fn.call(el); } catch (e) {}
    }
    if (screen.orientation && screen.orientation.lock) {
      try { screen.orientation.lock("landscape").catch(function () {}); } catch (e2) {}
    }
  },

  unlockAudio: function () {
    if (window._sharedAudioCtx) {
      try { window._sharedAudioCtx.resume(); } catch (e) {}
      return;
    }
    try {
      window._sharedAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      window._sharedAudioCtx.resume();
    } catch (e2) {}
  },

  start: function (evt) {
    if (evt) {
      evt.preventDefault();
      evt.stopPropagation();
    }
    var self = this;
    this.unlockAudio();
    this.requestFullscreen();
    this.requestMotionPermission().then(function () {
      self.active = true;
      document.body.classList.add("vr-stereo-active");
      if (self.panel) self.panel.style.display = "none";
      if (self.exitButton) self.exitButton.style.display = "block";
      self.configureLookControls(true);
      self.hookRenderer();
      self.resize();
      self.el.emit("mobile-stereo-started");
    });
  },

  stop: function (evt) {
    if (evt) {
      evt.preventDefault();
      evt.stopPropagation();
    }
    this.active = false;
    document.body.classList.remove("vr-stereo-active");
    if (this.panel) this.panel.style.display = "flex";
    if (this.exitButton) this.exitButton.style.display = "none";
    this.unhookRenderer();
    this.configureLookControls(false);
    this.resize();
    this.el.emit("mobile-stereo-ended");
  },

  configureLookControls: function (enabled) {
    var cam = document.querySelector("#cam");
    if (!cam) return;
    cam.setAttribute("look-controls", "enabled", true);
    cam.setAttribute("look-controls", "touchEnabled", !enabled);
    cam.setAttribute("look-controls", "magicWindowTrackingEnabled", true);
  },

  fixCanvas: function () {
    var canvas = this.el.canvas;
    if (!canvas) return;
    canvas.style.position = "fixed";
    canvas.style.left = "0";
    canvas.style.top = "0";
    canvas.style.width = "100vw";
    canvas.style.height = "100vh";
    canvas.style.touchAction = "none";
    canvas.style.webkitUserSelect = "none";
    canvas.style.userSelect = "none";
  },

  resize: function () {
    var renderer = this.el.renderer;
    if (!renderer) return;
    var ratio = this.active ? this.data.pixelRatio : Math.min(window.devicePixelRatio || 1, 1.25);
    renderer.setPixelRatio(ratio);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.fixCanvas();
  },

  hookRenderer: function () {
    var renderer = this.el.renderer;
    if (!renderer || this.renderHooked) return;

    var self = this;
    this.originalRender = renderer.render.bind(renderer);
    renderer.render = function (scene, camera) {
      if (!self.active || !scene || !camera) {
        return self.originalRender(scene, camera);
      }

      self.copyCamera(self.leftCamera, camera, -1);
      self.copyCamera(self.rightCamera, camera, 1);

      if (!self.debugLogged) {
        console.log("[mobile-stereo] active", {
          ipd: self.data.ipd,
          left: self.leftCamera.position.toArray(),
          right: self.rightCamera.position.toArray()
        });
        self.debugLogged = true;
      }

      var canvas = renderer.domElement;
      var width = canvas.width;
      var height = canvas.height;
      var half = Math.floor(width / 2);

      renderer.setScissorTest(true);
      renderer.setClearColor(0x87ceeb, 1);
      renderer.clear(true, true, true);

      renderer.setViewport(0, 0, half, height);
      renderer.setScissor(0, 0, half, height);
      self.originalRender(scene, self.leftCamera);

      renderer.setViewport(half, 0, width - half, height);
      renderer.setScissor(half, 0, width - half, height);
      self.originalRender(scene, self.rightCamera);

      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
    };
    this.renderHooked = true;
  },

  unhookRenderer: function () {
    var renderer = this.el.renderer;
    if (!renderer || !this.renderHooked || !this.originalRender) return;
    renderer.render = this.originalRender;
    renderer.setScissorTest(false);
    this.renderHooked = false;
    this.originalRender = null;
  },

  copyCamera: function (target, base, eye) {
    var w = window.innerWidth;
    var h = window.innerHeight;
    var aspect = Math.max((w * 0.5) / Math.max(h, 1), 0.01);
    base.updateMatrixWorld(true);
    target.near = base.near;
    target.far = base.far;
    target.fov = base.fov;
    target.aspect = aspect;
    target.zoom = base.zoom;
    target.quaternion.copy(base.getWorldQuaternion(this.eyeQuat));
    target.position.copy(base.getWorldPosition(this.eyeOffset));
    this.eyeOffset.set(eye * this.data.ipd * 0.5, 0, 0).applyQuaternion(target.quaternion);
    target.position.add(this.eyeOffset);
    target.updateProjectionMatrix();
    target.updateMatrixWorld(true);
  },

  tick: function (time, delta) {
    if (!this.active) return;

    var forward = 0;
    var right = 0;
    if (this.holdToMove || this.keys.KeyW || this.keys.ArrowUp || this.keys.w || this.keys.W) forward += 1;
    if (this.keys.KeyS || this.keys.ArrowDown || this.keys.s || this.keys.S) forward -= 1;
    if (this.keys.KeyD || this.keys.ArrowRight || this.keys.d || this.keys.D) right += 1;
    if (this.keys.KeyA || this.keys.ArrowLeft || this.keys.a || this.keys.A) right -= 1;
    if (!forward && !right) return;

    this.camEl = this.camEl || document.querySelector("#cam");
    if (!this.camEl) return;

    var camObj = this.camEl.object3D;
    var parent = camObj.parent;
    if (!parent) return;

    camObj.getWorldDirection(this._dir);
    this._fwd.set(-this._dir.x, 0, -this._dir.z);
    if (this._fwd.lengthSq() < 1e-6) return;
    this._fwd.normalize();
    this._right.crossVectors(this._fwd, this._up).normalize();

    this._delta.set(0, 0, 0);
    this._delta.addScaledVector(this._fwd, forward);
    this._delta.addScaledVector(this._right, right);
    if (this._delta.lengthSq() > 1) this._delta.normalize();

    var dt = Math.min(delta || 16, 100) / 1000;
    this._delta.multiplyScalar(this.data.moveSpeed * dt);

    camObj.getWorldPosition(this._worldBefore);
    this._worldAfter.copy(this._worldBefore).add(this._delta);

    this._localBefore.copy(this._worldBefore);
    this._localAfter.copy(this._worldAfter);
    parent.worldToLocal(this._localBefore);
    parent.worldToLocal(this._localAfter);

    camObj.position.x += this._localAfter.x - this._localBefore.x;
    camObj.position.z += this._localAfter.z - this._localBefore.z;
  }
});
