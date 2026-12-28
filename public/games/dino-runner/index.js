// Copyright (c) 2014 The Chromium Authors. All rights reserved.
// Optimized Blue-Sky / Green-Land / Yellow-Sun Day-Night Dino Runner.
(function () {
    'use strict';

    var DEFAULT_WIDTH = 600;
    var FPS = 60;
    var IS_HIDPI = window.devicePixelRatio > 1;
    var IS_IOS = /iPad|iPhone|iPod/.test(window.navigator.platform);
    var IS_MOBILE = /Android/.test(window.navigator.userAgent) || IS_IOS;
    var GROUND_TOP_Y = 131;
    var MAX_PARTICLES = 20;

    // Pre-rendered 2-frame pixel-art Yellow Sun (44x44 logical px each, drawn once)
    var SUN_FRAMES = null;
    function getSunFrames() {
        if (SUN_FRAMES) return SUN_FRAMES;
        SUN_FRAMES = [0, 1].map(function (frame) {
            var c = document.createElement('canvas');
            c.width = 44;
            c.height = 44;
            var ctx = c.getContext('2d');
            var cx = 22, cy = 22;

            // Soft warm outer glow
            ctx.fillStyle = 'rgba(255, 240, 140, 0.24)';
            ctx.fillRect(cx - 14, cy - 12, 28, 24);
            ctx.fillRect(cx - 12, cy - 14, 24, 28);

            // Pixel rays (subtle alternating length between frames)
            ctx.fillStyle = '#ffd538';
            var rMain = frame === 0 ? 15 : 16;
            var rDiag = frame === 0 ? 11 : 10;
            // Cardinal rays
            ctx.fillRect(cx - 1, cy - rMain - 2, 2, 4);
            ctx.fillRect(cx - 1, cy + rMain - 2, 2, 4);
            ctx.fillRect(cx - rMain - 2, cy - 1, 4, 2);
            ctx.fillRect(cx + rMain - 2, cy - 1, 4, 2);
            // Diagonal rays
            ctx.fillRect(cx - rDiag - 1, cy - rDiag - 1, 3, 3);
            ctx.fillRect(cx + rDiag - 2, cy - rDiag - 1, 3, 3);
            ctx.fillRect(cx - rDiag - 1, cy + rDiag - 2, 3, 3);
            ctx.fillRect(cx + rDiag - 2, cy + rDiag - 2, 3, 3);

            // Pixel-circle sun body (outer amber rim -> golden disc -> bright core)
            var drawDisk = function (r, color, ox, oy) {
                ctx.fillStyle = color;
                var r2 = r * r;
                for (var dy = -r; dy <= r; dy++) {
                    for (var dx = -r; dx <= r; dx++) {
                        if (dx * dx + dy * dy <= r2) {
                            ctx.fillRect(cx + ox + dx, cy + oy + dy, 1, 1);
                        }
                    }
                }
            };
            drawDisk(10, '#f59e0b', 0, 0);
            drawDisk(8, '#ffd426', 0, 0);
            drawDisk(5, '#fff6a6', -1, -1);
            return c;
        });
        return SUN_FRAMES;
    }

    function lerpColor(a, b, t) {
        var r = (a[0] + (b[0] - a[0]) * t + 0.5) | 0;
        var g = (a[1] + (b[1] - a[1]) * t + 0.5) | 0;
        var bl = (a[2] + (b[2] - a[2]) * t + 0.5) | 0;
        return 'rgb(' + r + ',' + g + ',' + bl + ')';
    }

    var LAND_DAY = [[73, 182, 78], [53, 150, 62], [38, 115, 48], [108, 224, 112]];
    var LAND_NIGHT = [[29, 89, 50], [20, 64, 36], [14, 45, 26], [46, 128, 72]];
    var PARTICLE_COLORS = ['#6ee774', '#38a148', '#d4a359'];

    function Runner(outerContainerId, opt_config) {
        if (Runner.instance_) return Runner.instance_;
        Runner.instance_ = this;

        this.outerContainerEl = document.querySelector(outerContainerId);
        this.containerEl = null;
        this.snackbarEl = null;
        this.detailsButton = this.outerContainerEl.querySelector('#details-button');

        this.config = opt_config || Runner.config;
        this.dimensions = {
            WIDTH: Runner.defaultDimensions.WIDTH,
            HEIGHT: Runner.defaultDimensions.HEIGHT
        };

        this.canvas = null;
        this.canvasCtx = null;
        this.tRex = null;
        this.distanceMeter = null;
        this.distanceRan = 0;
        this.invulnerableUntil = 0;
        this.highestScore = 0;
        this.lastPostedScore_ = -1;

        this.time = 0;
        this.runningTime = 0;
        this.msPerFrame = 1000 / FPS;
        this.currentSpeed = this.config.SPEED;

        this.obstacles = [];

        // Zero-GC fixed particle pool
        this.particlePool = new Array(MAX_PARTICLES);
        for (var i = 0; i < MAX_PARTICLES; i++) {
            this.particlePool[i] = { active: false, x: 0, y: 0, vx: 0, vy: 0, size: 2, life: 0, color: '#6ee774' };
        }
        this.particleCursor = 0;

        this.activated = false;
        this.playing = false;
        this.crashed = false;
        this.paused = false;
        this.inverted = false;
        this.invertTimer = 0;
        this.invertTrigger = false;
        this.introFinished_ = false;
        this.resizeTimerId_ = null;
        this.playCount = 0;

        this.audioBuffer = null;
        this.soundFx = {};
        this.audioContext = null;

        this.images = {};
        this.imagesLoaded = 0;

        if (this.isDisabled()) {
            this.setupDisabledRunner();
        } else {
            this.loadImages();
        }
    }
    window['Runner'] = Runner;

    Runner.config = {
        ACCELERATION: 0.001,
        BG_CLOUD_SPEED: 0.2,
        BOTTOM_PAD: 10,
        CLEAR_TIME: 3000,
        CLOUD_FREQUENCY: 0.5,
        GAMEOVER_CLEAR_TIME: 750,
        GAP_COEFFICIENT: 0.6,
        GRAVITY: 0.6,
        INITIAL_JUMP_VELOCITY: 12,
        INVERT_FADE_DURATION: 12000,
        INVERT_DISTANCE: 700,
        MAX_BLINK_COUNT: 3,
        MAX_CLOUDS: 6,
        MAX_OBSTACLE_LENGTH: 3,
        MAX_OBSTACLE_DUPLICATION: 2,
        MAX_SPEED: 13,
        MIN_JUMP_HEIGHT: 35,
        MOBILE_SPEED_COEFFICIENT: 1.2,
        RESOURCE_TEMPLATE_ID: 'audio-resources',
        SPEED: 6,
        SPEED_DROP_COEFFICIENT: 3,
        ARCADE_MODE_INITIAL_TOP_POSITION: 35,
        ARCADE_MODE_TOP_POSITION_PERCENT: 0.1
    };

    Runner.defaultDimensions = { WIDTH: DEFAULT_WIDTH, HEIGHT: 150 };

    Runner.classes = {
        ARCADE_MODE: 'arcade-mode',
        CANVAS: 'runner-canvas',
        CONTAINER: 'runner-container',
        CRASHED: 'crashed',
        ICON: 'icon-offline',
        INVERTED: 'inverted',
        SNACKBAR: 'snackbar',
        SNACKBAR_SHOW: 'snackbar-show',
        TOUCH_CONTROLLER: 'controller'
    };

    Runner.spriteDefinition = {
        LDPI: {
            CACTUS_LARGE: { x: 332, y: 2 },
            CACTUS_SMALL: { x: 228, y: 2 },
            CLOUD: { x: 86, y: 2 },
            HORIZON: { x: 2, y: 54 },
            MOON: { x: 484, y: 2 },
            PTERODACTYL: { x: 134, y: 2 },
            RESTART: { x: 2, y: 2 },
            TEXT_SPRITE: { x: 655, y: 2 },
            TREX: { x: 848, y: 2 },
            STAR: { x: 645, y: 2 }
        },
        HDPI: {
            CACTUS_LARGE: { x: 652, y: 2 },
            CACTUS_SMALL: { x: 446, y: 2 },
            CLOUD: { x: 166, y: 2 },
            HORIZON: { x: 2, y: 104 },
            MOON: { x: 954, y: 2 },
            PTERODACTYL: { x: 260, y: 2 },
            RESTART: { x: 2, y: 2 },
            TEXT_SPRITE: { x: 1294, y: 2 },
            TREX: { x: 1678, y: 2 },
            STAR: { x: 1276, y: 2 }
        }
    };

    Runner.sounds = {
        BUTTON_PRESS: 'offline-sound-press',
        HIT: 'offline-sound-hit',
        SCORE: 'offline-sound-reached'
    };

    Runner.keycodes = {
        JUMP: { '38': 1, '32': 1 },
        DUCK: { '40': 1 },
        RESTART: { '13': 1 }
    };

    Runner.events = {
        ANIM_END: 'animationend',
        WEBKIT_ANIM_END: 'webkitAnimationEnd',
        CLICK: 'click',
        KEYDOWN: 'keydown',
        KEYUP: 'keyup',
        MOUSEDOWN: 'mousedown',
        MOUSEUP: 'mouseup',
        RESIZE: 'resize',
        TOUCHEND: 'touchend',
        TOUCHSTART: 'touchstart',
        VISIBILITY: 'visibilitychange',
        BLUR: 'blur',
        FOCUS: 'focus',
        LOAD: 'load'
    };

    Runner.prototype = {
        isDisabled: function () { return false; },

        setupDisabledRunner: function () {
            this.containerEl = document.createElement('div');
            this.containerEl.className = Runner.classes.SNACKBAR;
            this.containerEl.textContent = loadTimeData.getValue('disabledEasterEgg');
            this.outerContainerEl.appendChild(this.containerEl);
            document.addEventListener(Runner.events.KEYDOWN, function (e) {
                if (Runner.keycodes.JUMP[e.keyCode]) {
                    this.containerEl.classList.add(Runner.classes.SNACKBAR_SHOW);
                    document.querySelector('.icon').classList.add('icon-disabled');
                }
            }.bind(this));
        },

        updateConfigSetting: function (setting, value) {
            if (setting in this.config && value != undefined) {
                this.config[setting] = value;
                switch (setting) {
                    case 'GRAVITY':
                    case 'MIN_JUMP_HEIGHT':
                    case 'SPEED_DROP_COEFFICIENT':
                        this.tRex.config[setting] = value;
                        break;
                    case 'INITIAL_JUMP_VELOCITY':
                        this.tRex.setJumpVelocity(value);
                        break;
                    case 'SPEED':
                        this.setSpeed(value);
                        break;
                }
            }
        },

        loadImages: function () {
            if (IS_HIDPI) {
                Runner.imageSprite = document.getElementById('offline-resources-2x');
                this.spriteDef = Runner.spriteDefinition.HDPI;
            } else {
                Runner.imageSprite = document.getElementById('offline-resources-1x');
                this.spriteDef = Runner.spriteDefinition.LDPI;
            }
            if (Runner.imageSprite.complete) {
                this.init();
            } else {
                Runner.imageSprite.addEventListener(Runner.events.LOAD, this.init.bind(this));
            }
        },

        loadSounds: function () {
            if (!IS_IOS && !this.audioContext) {
                var AudioCtx = window.AudioContext || window.webkitAudioContext;
                if (!AudioCtx) return;
                this.audioContext = new AudioCtx();
                var resourceTemplate = document.getElementById(this.config.RESOURCE_TEMPLATE_ID).content;
                for (var sound in Runner.sounds) {
                    var el = resourceTemplate.getElementById(Runner.sounds[sound]);
                    if (!el) continue;
                    var soundSrc = el.src.substr(el.src.indexOf(',') + 1);
                    var buffer = decodeBase64ToArrayBuffer(soundSrc);
                    this.audioContext.decodeAudioData(buffer, function (index, audioData) {
                        this.soundFx[index] = audioData;
                    }.bind(this, sound));
                }
            }
        },

        setSpeed: function (opt_speed) {
            var speed = opt_speed || this.currentSpeed;
            if (this.dimensions.WIDTH < DEFAULT_WIDTH) {
                var mobileSpeed = speed * this.dimensions.WIDTH / DEFAULT_WIDTH *
                    this.config.MOBILE_SPEED_COEFFICIENT;
                this.currentSpeed = mobileSpeed > speed ? speed : mobileSpeed;
            } else if (opt_speed) {
                this.currentSpeed = opt_speed;
            }
        },

        syncGroundLine: function (scale, translateY) {
            var topOffset = this.containerEl ? this.containerEl.offsetTop : 30;
            var screenY = scale ? (scale * (translateY + GROUND_TOP_Y)) : (topOffset + GROUND_TOP_Y);
            document.documentElement.style.setProperty('--ground-y', Math.round(screenY) + 'px');
        },

        spawnDust: function (x, y, count) {
            for (var i = 0; i < count; i++) {
                var p = this.particlePool[this.particleCursor];
                this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
                p.active = true;
                p.x = x + Math.random() * 14;
                p.y = y - Math.random() * 3;
                p.vx = -1.3 - Math.random() * 2.1;
                p.vy = -0.6 - Math.random() * 1.7;
                p.size = Math.random() > 0.5 ? 3 : 2;
                p.life = 1;
                p.color = PARTICLE_COLORS[i % PARTICLE_COLORS.length];
            }
        },

        updateParticles: function (deltaTime) {
            var dt = deltaTime / 16.67;
            var ctx = this.canvasCtx;
            for (var i = 0; i < MAX_PARTICLES; i++) {
                var p = this.particlePool[i];
                if (!p.active) continue;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.vy += 0.14 * dt;
                p.life -= 0.055 * dt;
                if (p.life <= 0) {
                    p.active = false;
                    continue;
                }
                ctx.globalAlpha = p.life;
                ctx.fillStyle = p.color;
                ctx.fillRect((p.x + 0.5) | 0, (p.y + 0.5) | 0, p.size, p.size);
            }
            ctx.globalAlpha = 1;
        },

        drawShield: function (now) {
            var remaining = this.invulnerableUntil - now;
            if (remaining <= 0) return;
            if (remaining < 550 && (((remaining / 75) | 0) & 1) === 0) return;

            var w = this.tRex.ducking ? Trex.config.WIDTH_DUCK : Trex.config.WIDTH;
            var h = this.tRex.ducking ? Trex.config.HEIGHT_DUCK : Trex.config.HEIGHT;
            var cx = this.tRex.xPos + w * 0.5;
            var cy = this.tRex.yPos + (this.tRex.ducking ? Trex.config.HEIGHT - h * 0.5 : h * 0.5);
            var ctx = this.canvasCtx;
            ctx.save();
            ctx.strokeStyle = '#ffe066';
            ctx.lineWidth = 2;
            ctx.setLineDash([4, 3]);
            ctx.globalAlpha = 0.9;
            ctx.beginPath();
            ctx.ellipse(cx, cy, w * 0.58, h * 0.60, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
        },

        init: function () {
            var icon = document.querySelector('.' + Runner.classes.ICON);
            if (icon) icon.style.visibility = 'hidden';

            this.adjustDimensions();
            this.setSpeed();
            this.syncGroundLine(0, 0);

            this.containerEl = document.createElement('div');
            this.containerEl.className = Runner.classes.CONTAINER;

            this.canvas = createCanvas(this.containerEl, this.dimensions.WIDTH,
                this.dimensions.HEIGHT, Runner.classes.PLAYER);
            this.canvasCtx = this.canvas.getContext('2d');
            Runner.updateCanvasScaling(this.canvas);

            this.horizon = new Horizon(this.canvas, this.spriteDef, this.dimensions,
                this.config.GAP_COEFFICIENT);
            this.distanceMeter = new DistanceMeter(this.canvas,
                this.spriteDef.TEXT_SPRITE, this.dimensions.WIDTH);
            this.tRex = new Trex(this.canvas, this.spriteDef.TREX);

            this.outerContainerEl.appendChild(this.containerEl);
            if (IS_MOBILE) this.createTouchController();

            this.startListening();
            this.update();

            window.addEventListener(Runner.events.RESIZE, this.debounceResize.bind(this));
        },

        createTouchController: function () {
            this.touchController = document.createElement('div');
            this.touchController.className = Runner.classes.TOUCH_CONTROLLER;
            this.outerContainerEl.appendChild(this.touchController);
        },

        debounceResize: function () {
            if (!this.resizeTimerId_) {
                this.resizeTimerId_ = setInterval(this.adjustDimensions.bind(this), 250);
            }
        },

        adjustDimensions: function () {
            clearInterval(this.resizeTimerId_);
            this.resizeTimerId_ = null;

            var wasRunning = this.playing && !this.paused && !this.crashed;
            var boxStyles = window.getComputedStyle(this.outerContainerEl);
            var padding = parseFloat(boxStyles.paddingLeft) || 0;

            this.dimensions.WIDTH = Math.min(DEFAULT_WIDTH, this.outerContainerEl.offsetWidth - padding * 2);
            if (this.activated) {
                this.setArcadeModeContainerScale();
            } else {
                this.syncGroundLine(0, 0);
            }

            if (this.canvas) {
                this.canvas.width = this.dimensions.WIDTH;
                this.canvas.height = this.dimensions.HEIGHT;
                Runner.updateCanvasScaling(this.canvas);

                this.distanceMeter.calcXPos(this.dimensions.WIDTH);
                this.clearCanvas();
                this.horizon.update(0, 0, true, this.inverted);
                this.tRex.update(0);

                if (this.playing || this.crashed || this.paused) {
                    this.containerEl.style.width = this.dimensions.WIDTH + 'px';
                    this.containerEl.style.height = this.dimensions.HEIGHT + 'px';
                    this.distanceMeter.update(0, Math.ceil(this.distanceRan));
                    this.stop();
                } else {
                    this.tRex.draw(0, 0);
                }

                if (this.crashed && this.gameOverPanel) {
                    this.gameOverPanel.updateDimensions(this.dimensions.WIDTH);
                    this.gameOverPanel.draw();
                }
                if (wasRunning) this.play();
            }
        },

        playIntro: function () {
            if (!this.activated && !this.crashed) {
                this.playingIntro = true;
                this.tRex.playingIntro = true;

                var keyframes =
                    '@-webkit-keyframes intro{from{width:' + Trex.config.WIDTH + 'px}to{width:' + this.dimensions.WIDTH + 'px}}' +
                    '@keyframes intro{from{width:' + Trex.config.WIDTH + 'px}to{width:' + this.dimensions.WIDTH + 'px}}';
                var sheet = document.createElement('style');
                sheet.textContent = keyframes;
                document.head.appendChild(sheet);

                var onEnd = this.startGame.bind(this);
                this.containerEl.addEventListener(Runner.events.ANIM_END, onEnd);
                this.containerEl.addEventListener(Runner.events.WEBKIT_ANIM_END, onEnd);

                this.containerEl.style.webkitAnimation = 'intro .4s ease-out 1 both';
                this.containerEl.style.animation = 'intro .4s ease-out 1 both';
                this.containerEl.style.width = this.dimensions.WIDTH + 'px';

                this.playing = true;
                this.activated = true;
            } else if (this.crashed) {
                this.restart();
            }
        },

        startGame: function () {
            if (this.introFinished_) return;
            this.introFinished_ = true;

            this.setArcadeMode();
            this.runningTime = 0;
            this.playingIntro = false;
            this.tRex.playingIntro = false;
            this.containerEl.style.webkitAnimation = '';
            this.containerEl.style.animation = '';
            this.playCount++;

            document.addEventListener(Runner.events.VISIBILITY, this.onVisibilityChange.bind(this));
            window.addEventListener(Runner.events.BLUR, this.onVisibilityChange.bind(this));
            window.addEventListener(Runner.events.FOCUS, this.onVisibilityChange.bind(this));
        },

        clearCanvas: function () {
            this.canvasCtx.clearRect(0, 0, this.dimensions.WIDTH, this.dimensions.HEIGHT);
        },

        update: function () {
            this.updatePending = false;

            var now = getTimeStamp();
            var deltaTime = Math.min(50, now - (this.time || now));
            this.time = now;

            if (this.playing) {
                this.clearCanvas();

                if (this.tRex.jumping) {
                    this.tRex.updateJump(deltaTime);
                    if (!this.tRex.jumping) {
                        this.spawnDust(this.tRex.xPos + 8, this.tRex.groundYPos + 44, 6);
                    }
                }

                this.runningTime += deltaTime;
                var hasObstacles = this.runningTime > this.config.CLEAR_TIME;

                if (this.tRex.jumpCount == 1 && !this.playingIntro) {
                    this.playIntro();
                }

                if (this.playingIntro) {
                    this.horizon.update(0, this.currentSpeed, hasObstacles, false);
                } else {
                    deltaTime = !this.activated ? 0 : deltaTime;
                    this.horizon.update(deltaTime, this.currentSpeed, hasObstacles, this.inverted);
                }

                this.updateParticles(deltaTime);

                var collision = hasObstacles && now >= this.invulnerableUntil &&
                    this.horizon.obstacles[0] &&
                    checkForCollision(this.horizon.obstacles[0], this.tRex);

                if (!collision) {
                    this.distanceRan += this.currentSpeed * deltaTime / this.msPerFrame;
                    if (window.parent !== window) {
                        var curScore = this.getCurrentScore();
                        if (curScore !== this.lastPostedScore_) {
                            this.lastPostedScore_ = curScore;
                            window.parent.postMessage({ type: 'ah-dino-score', score: curScore }, '*');
                        }
                    }
                    if (this.currentSpeed < this.config.MAX_SPEED) {
                        this.currentSpeed += this.config.ACCELERATION;
                    }
                } else {
                    this.gameOver();
                }

                var playAchievementSound = this.distanceMeter.update(deltaTime,
                    Math.ceil(this.distanceRan));
                if (playAchievementSound) this.playSound(this.soundFx.SCORE);

                // Smooth Day <-> Night cycle every 700 points
                if (this.invertTimer > this.config.INVERT_FADE_DURATION) {
                    this.invertTimer = 0;
                    this.invertTrigger = false;
                    this.invert();
                } else if (this.invertTimer) {
                    this.invertTimer += deltaTime;
                } else {
                    var actualDistance = this.distanceMeter.getActualDistance(Math.ceil(this.distanceRan));
                    if (actualDistance > 0) {
                        this.invertTrigger = !(actualDistance % this.config.INVERT_DISTANCE);
                        if (this.invertTrigger && this.invertTimer === 0) {
                            this.invertTimer += deltaTime;
                            this.invert();
                        }
                    }
                }
            }

            if (this.playing || (!this.activated &&
                this.tRex.blinkCount < Runner.config.MAX_BLINK_COUNT)) {
                this.tRex.update(deltaTime);
                if (this.playing) this.drawShield(now);
                this.scheduleNextUpdate();
            }
        },

        handleEvent: function (e) {
            switch (e.type) {
                case Runner.events.KEYDOWN:
                case Runner.events.TOUCHSTART:
                case Runner.events.MOUSEDOWN:
                    this.onKeyDown(e);
                    break;
                case Runner.events.KEYUP:
                case Runner.events.TOUCHEND:
                case Runner.events.MOUSEUP:
                    this.onKeyUp(e);
                    break;
            }
        },

        startListening: function () {
            document.addEventListener(Runner.events.KEYDOWN, this);
            document.addEventListener(Runner.events.KEYUP, this);
            if (IS_MOBILE) {
                this.touchController.addEventListener(Runner.events.TOUCHSTART, this);
                this.touchController.addEventListener(Runner.events.TOUCHEND, this);
                this.containerEl.addEventListener(Runner.events.TOUCHSTART, this);
            } else {
                document.addEventListener(Runner.events.MOUSEDOWN, this);
                document.addEventListener(Runner.events.MOUSEUP, this);
            }
        },

        stopListening: function () {
            document.removeEventListener(Runner.events.KEYDOWN, this);
            document.removeEventListener(Runner.events.KEYUP, this);
            if (IS_MOBILE) {
                this.touchController.removeEventListener(Runner.events.TOUCHSTART, this);
                this.touchController.removeEventListener(Runner.events.TOUCHEND, this);
                this.containerEl.removeEventListener(Runner.events.TOUCHSTART, this);
            } else {
                document.removeEventListener(Runner.events.MOUSEDOWN, this);
                document.removeEventListener(Runner.events.MOUSEUP, this);
            }
        },

        onKeyDown: function (e) {
            if (IS_MOBILE && this.playing) e.preventDefault();

            if (e.target != this.detailsButton) {
                if (!this.crashed && (Runner.keycodes.JUMP[e.keyCode] ||
                    e.type == Runner.events.TOUCHSTART)) {
                    if (!this.playing) {
                        this.loadSounds();
                        this.playing = true;
                        if (window.parent !== window) {
                            window.parent.postMessage({ type: 'ah-dino-start' }, '*');
                        }
                        this.update();
                        if (window.errorPageController) errorPageController.trackEasterEgg();
                    }
                    if (!this.tRex.jumping && !this.tRex.ducking) {
                        this.playSound(this.soundFx.BUTTON_PRESS);
                        this.spawnDust(this.tRex.xPos + 6, this.tRex.groundYPos + 45, 5);
                        this.tRex.startJump(this.currentSpeed);
                    }
                }
                if (this.crashed && e.type == Runner.events.TOUCHSTART &&
                    e.currentTarget == this.containerEl) {
                    this.restart();
                }
            }

            if (this.playing && !this.crashed && Runner.keycodes.DUCK[e.keyCode]) {
                e.preventDefault();
                if (this.tRex.jumping) {
                    this.tRex.setSpeedDrop();
                } else if (!this.tRex.jumping && !this.tRex.ducking) {
                    this.tRex.setDuck(true);
                }
            }
        },

        onKeyUp: function (e) {
            var keyCode = String(e.keyCode);
            var isJumpKey = Runner.keycodes.JUMP[keyCode] ||
                e.type == Runner.events.TOUCHEND ||
                e.type == Runner.events.MOUSEUP;

            if (this.isRunning() && isJumpKey) {
                this.tRex.endJump();
            } else if (Runner.keycodes.DUCK[keyCode]) {
                this.tRex.speedDrop = false;
                this.tRex.setDuck(false);
            } else if (this.crashed) {
                var deltaTime = getTimeStamp() - this.time;
                if (Runner.keycodes.RESTART[keyCode] || this.isLeftClickOnCanvas(e) ||
                    (deltaTime >= this.config.GAMEOVER_CLEAR_TIME && Runner.keycodes.JUMP[keyCode])) {
                    this.restart();
                }
            } else if (this.paused && isJumpKey) {
                this.tRex.reset();
                this.play();
            }
        },

        isLeftClickOnCanvas: function (e) {
            return e.button != null && e.button < 2 &&
                e.type == Runner.events.MOUSEUP && e.target == this.canvas;
        },

        scheduleNextUpdate: function () {
            if (!this.updatePending) {
                this.updatePending = true;
                this.raqId = requestAnimationFrame(this.update.bind(this));
            }
        },

        isRunning: function () { return !!this.raqId; },

        getCurrentScore: function () {
            return this.distanceMeter ?
                this.distanceMeter.getActualDistance(Math.ceil(this.distanceRan)) : 0;
        },

        gameOver: function () {
            if (window.parent !== window) {
                window.parent.postMessage({ type: 'ah-dino-over', score: this.getCurrentScore() }, '*');
            }
            this.playSound(this.soundFx.HIT);
            vibrate(200);

            this.stop();
            this.crashed = true;
            this.distanceMeter.acheivement = false;
            this.tRex.update(100, Trex.status.CRASHED);

            if (!this.gameOverPanel) {
                this.gameOverPanel = new GameOverPanel(this.canvas,
                    this.spriteDef.TEXT_SPRITE, this.spriteDef.RESTART, this.dimensions);
            } else {
                this.gameOverPanel.draw();
            }

            if (this.distanceRan > this.highestScore) {
                this.highestScore = Math.ceil(this.distanceRan);
                this.distanceMeter.setHighScore(this.highestScore);
            }
            this.time = getTimeStamp();
        },

        stop: function () {
            this.playing = false;
            this.paused = true;
            cancelAnimationFrame(this.raqId);
            this.raqId = 0;
        },

        play: function () {
            if (!this.crashed) {
                this.playing = true;
                this.paused = false;
                this.tRex.update(0, Trex.status.RUNNING);
                this.time = getTimeStamp();
                this.update();
            }
        },

        restart: function () {
            if (!this.raqId) {
                this.playCount++;
                this.runningTime = 0;
                this.playing = true;
                this.crashed = false;
                this.distanceRan = 0;
                this.invulnerableUntil = 0;
                this.lastPostedScore_ = -1;
                for (var i = 0; i < MAX_PARTICLES; i++) this.particlePool[i].active = false;

                this.setSpeed(this.config.SPEED);
                this.time = getTimeStamp();
                this.containerEl.classList.remove(Runner.classes.CRASHED);
                this.clearCanvas();
                this.distanceMeter.reset(this.highestScore);
                this.horizon.reset();
                this.tRex.reset();
                this.playSound(this.soundFx.BUTTON_PRESS);
                this.invert(true);
                this.update();
            }
        },

        revive: function () {
            if (!this.crashed) return;
            var rawDistance = this.distanceRan;
            this.restart();
            this.distanceRan = rawDistance;
            this.distanceMeter.update(0, rawDistance);
            this.invulnerableUntil = getTimeStamp() + 2000;
            if (window.parent !== window) {
                var score = this.getCurrentScore();
                this.lastPostedScore_ = score;
                window.parent.postMessage({ type: 'ah-dino-start' }, '*');
                window.parent.postMessage({ type: 'ah-dino-score', score: score }, '*');
            }
        },

        startFromParent: function () {
            if (this.crashed) return;
            this.onKeyDown({
                type: Runner.events.KEYDOWN,
                target: document.body,
                keyCode: 32,
                preventDefault: function () {}
            });
        },

        handleParentMessage: function (event) {
            if (event.source !== window.parent || event.origin !== window.location.origin) return;
            if (event.data?.type === 'ah-dino-start') this.startFromParent();
            if (event.data?.type === 'ah-dino-restart') this.restart();
            if (event.data?.type === 'ah-dino-revive') this.revive();
            if (event.data?.type === 'ah-dino-keydown' || event.data?.type === 'ah-dino-keyup') {
                var keyCodes = { Space: 32, ArrowUp: 38, ArrowDown: 40 };
                var keyCode = keyCodes[event.data.code];
                if (!keyCode) return;
                var isDown = event.data.type === 'ah-dino-keydown';
                var keyEvent = {
                    type: isDown ? Runner.events.KEYDOWN : Runner.events.KEYUP,
                    target: document.body,
                    keyCode: keyCode,
                    code: event.data.code,
                    preventDefault: function () {}
                };
                if (isDown) this.onKeyDown(keyEvent);
                else this.onKeyUp(keyEvent);
            }
        },

        setArcadeMode: function () {
            document.body.classList.add(Runner.classes.ARCADE_MODE);
            this.setArcadeModeContainerScale();
        },

        setArcadeModeContainerScale: function () {
            var windowHeight = window.innerHeight;
            var scale = Math.max(1, Math.min(windowHeight / this.dimensions.HEIGHT, window.innerWidth / this.dimensions.WIDTH));
            var translateY = Math.max(0, (windowHeight - this.dimensions.HEIGHT * scale) / (2 * scale));

            this.containerEl.style.top = '0px';
            this.containerEl.style.transform = 'scale(' + scale + ') translateY(' + translateY + 'px)';
            this.syncGroundLine(scale, translateY);
        },

        onVisibilityChange: function (e) {
            if (document.hidden || document.webkitHidden || e.type == 'blur' ||
                document.visibilityState != 'visible') {
                this.stop();
            } else if (!this.crashed) {
                this.tRex.reset();
                this.play();
            }
        },

        playSound: function (soundBuffer) {
            if (soundBuffer && this.audioContext) {
                var sourceNode = this.audioContext.createBufferSource();
                sourceNode.buffer = soundBuffer;
                sourceNode.connect(this.audioContext.destination);
                sourceNode.start(0);
            }
        },

        invert: function (reset) {
            if (reset) {
                document.body.classList.toggle(Runner.classes.INVERTED, false);
                this.invertTimer = 0;
                this.inverted = false;
            } else {
                this.inverted = document.body.classList.toggle(Runner.classes.INVERTED, this.invertTrigger);
            }
        }
    };

    Runner.updateCanvasScaling = function (canvas, opt_width, opt_height) {
        var context = canvas.getContext('2d');
        var devicePixelRatio = Math.floor(window.devicePixelRatio) || 1;
        var backingStoreRatio = Math.floor(context.webkitBackingStorePixelRatio) || 1;
        var ratio = devicePixelRatio / backingStoreRatio;

        if (devicePixelRatio !== backingStoreRatio) {
            var oldWidth = opt_width || canvas.width;
            var oldHeight = opt_height || canvas.height;
            canvas.width = oldWidth * ratio;
            canvas.height = oldHeight * ratio;
            canvas.style.width = oldWidth + 'px';
            canvas.style.height = oldHeight + 'px';
            context.scale(ratio, ratio);
            context.imageSmoothingEnabled = false;
            return true;
        } else if (devicePixelRatio == 1) {
            canvas.style.width = canvas.width + 'px';
            canvas.style.height = canvas.height + 'px';
        }
        context.imageSmoothingEnabled = false;
        return false;
    };

    function getRandomNum(min, max) {
        return Math.floor(Math.random() * (max - min + 1)) + min;
    }

    function vibrate(duration) {
        if (IS_MOBILE && window.navigator.vibrate) window.navigator.vibrate(duration);
    }

    function createCanvas(container, width, height, opt_classname) {
        var canvas = document.createElement('canvas');
        canvas.className = opt_classname ? Runner.classes.CANVAS + ' ' + opt_classname : Runner.classes.CANVAS;
        canvas.width = width;
        canvas.height = height;
        container.appendChild(canvas);
        return canvas;
    }

    function decodeBase64ToArrayBuffer(base64String) {
        var len = (base64String.length / 4) * 3;
        var str = atob(base64String);
        var arrayBuffer = new ArrayBuffer(len);
        var bytes = new Uint8Array(arrayBuffer);
        for (var i = 0; i < len; i++) bytes[i] = str.charCodeAt(i);
        return bytes.buffer;
    }

    function getTimeStamp() {
        return IS_IOS ? new Date().getTime() : performance.now();
    }

    function GameOverPanel(canvas, textImgPos, restartImgPos, dimensions) {
        this.canvas = canvas;
        this.canvasCtx = canvas.getContext('2d');
        this.canvasDimensions = dimensions;
        this.textImgPos = textImgPos;
        this.restartImgPos = restartImgPos;
        this.draw();
    }

    GameOverPanel.dimensions = {
        TEXT_X: 0, TEXT_Y: 13, TEXT_WIDTH: 191, TEXT_HEIGHT: 11,
        RESTART_WIDTH: 36, RESTART_HEIGHT: 32
    };

    GameOverPanel.prototype = {
        updateDimensions: function (width, opt_height) {
            this.canvasDimensions.WIDTH = width;
            if (opt_height) this.canvasDimensions.HEIGHT = opt_height;
        },
        draw: function () {
            var d = GameOverPanel.dimensions;
            var centerX = this.canvasDimensions.WIDTH / 2;
            var mul = IS_HIDPI ? 2 : 1;

            this.canvasCtx.drawImage(Runner.imageSprite,
                this.textImgPos.x + d.TEXT_X * mul, this.textImgPos.y + d.TEXT_Y * mul,
                d.TEXT_WIDTH * mul, d.TEXT_HEIGHT * mul,
                Math.round(centerX - d.TEXT_WIDTH / 2), Math.round((this.canvasDimensions.HEIGHT - 25) / 3),
                d.TEXT_WIDTH, d.TEXT_HEIGHT);

            this.canvasCtx.drawImage(Runner.imageSprite,
                this.restartImgPos.x, this.restartImgPos.y,
                d.RESTART_WIDTH * mul, d.RESTART_HEIGHT * mul,
                centerX - d.RESTART_WIDTH / 2, this.canvasDimensions.HEIGHT / 2,
                d.RESTART_WIDTH, d.RESTART_HEIGHT);
        }
    };

    function checkForCollision(obstacle, tRex) {
        var tRexBox = new CollisionBox(tRex.xPos + 1, tRex.yPos + 1, tRex.config.WIDTH - 2, tRex.config.HEIGHT - 2);
        var obstacleBox = new CollisionBox(obstacle.xPos + 1, obstacle.yPos + 1,
            obstacle.typeConfig.width * obstacle.size - 2, obstacle.typeConfig.height - 2);

        if (boxCompare(tRexBox, obstacleBox)) {
            var collisionBoxes = obstacle.collisionBoxes;
            var tRexCollisionBoxes = tRex.ducking ? Trex.collisionBoxes.DUCKING : Trex.collisionBoxes.RUNNING;
            for (var t = 0; t < tRexCollisionBoxes.length; t++) {
                for (var i = 0; i < collisionBoxes.length; i++) {
                    var adjTrex = createAdjustedCollisionBox(tRexCollisionBoxes[t], tRexBox);
                    var adjObs = createAdjustedCollisionBox(collisionBoxes[i], obstacleBox);
                    if (boxCompare(adjTrex, adjObs)) return [adjTrex, adjObs];
                }
            }
        }
        return false;
    }

    function createAdjustedCollisionBox(box, adj) {
        return new CollisionBox(box.x + adj.x, box.y + adj.y, box.width, box.height);
    }

    function boxCompare(a, b) {
        return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    }

    function CollisionBox(x, y, w, h) {
        this.x = x; this.y = y; this.width = w; this.height = h;
    }

    function Obstacle(canvasCtx, type, spriteImgPos, dimensions, gapCoefficient, speed, opt_xOffset) {
        this.canvasCtx = canvasCtx;
        this.spritePos = spriteImgPos;
        this.typeConfig = type;
        this.gapCoefficient = gapCoefficient;
        this.size = getRandomNum(1, Obstacle.MAX_OBSTACLE_LENGTH);
        this.dimensions = dimensions;
        this.remove = false;
        this.xPos = dimensions.WIDTH + (opt_xOffset || 0);
        this.yPos = 0;
        this.width = 0;
        this.collisionBoxes = [];
        this.gap = 0;
        this.speedOffset = 0;
        this.currentFrame = 0;
        this.timer = 0;
        this.init(speed);
    }

    Obstacle.MAX_GAP_COEFFICIENT = 1.5;
    Obstacle.MAX_OBSTACLE_LENGTH = 3;

    Obstacle.prototype = {
        init: function (speed) {
            this.cloneCollisionBoxes();
            if (this.size > 1 && this.typeConfig.multipleSpeed > speed) this.size = 1;
            this.width = this.typeConfig.width * this.size;

            if (Array.isArray(this.typeConfig.yPos)) {
                var yPosConfig = IS_MOBILE ? this.typeConfig.yPosMobile : this.typeConfig.yPos;
                this.yPos = yPosConfig[getRandomNum(0, yPosConfig.length - 1)];
            } else {
                this.yPos = this.typeConfig.yPos;
            }
            this.draw();

            if (this.size > 1) {
                this.collisionBoxes[1].width = this.width - this.collisionBoxes[0].width - this.collisionBoxes[2].width;
                this.collisionBoxes[2].x = this.width - this.collisionBoxes[2].width;
            }
            if (this.typeConfig.speedOffset) {
                this.speedOffset = Math.random() > 0.5 ? this.typeConfig.speedOffset : -this.typeConfig.speedOffset;
            }
            this.gap = this.getGap(this.gapCoefficient, speed);
        },

        draw: function () {
            var mul = IS_HIDPI ? 2 : 1;
            var sourceWidth = this.typeConfig.width * mul;
            var sourceHeight = this.typeConfig.height * mul;
            var sourceX = (sourceWidth * this.size) * (0.5 * (this.size - 1)) + this.spritePos.x;
            if (this.currentFrame > 0) sourceX += sourceWidth * this.currentFrame;

            this.canvasCtx.drawImage(Runner.imageSprite,
                sourceX, this.spritePos.y, sourceWidth * this.size, sourceHeight,
                this.xPos, this.yPos, this.typeConfig.width * this.size, this.typeConfig.height);
        },

        update: function (deltaTime, speed) {
            if (!this.remove) {
                if (this.typeConfig.speedOffset) speed += this.speedOffset;
                this.xPos -= Math.floor((speed * FPS / 1000) * deltaTime);

                if (this.typeConfig.numFrames) {
                    this.timer += deltaTime;
                    if (this.timer >= this.typeConfig.frameRate) {
                        this.currentFrame = this.currentFrame == this.typeConfig.numFrames - 1 ? 0 : this.currentFrame + 1;
                        this.timer = 0;
                    }
                }
                this.draw();
                if (!this.isVisible()) this.remove = true;
            }
        },

        getGap: function (gapCoefficient, speed) {
            var minGap = Math.round(this.width * speed + this.typeConfig.minGap * gapCoefficient);
            return getRandomNum(minGap, Math.round(minGap * Obstacle.MAX_GAP_COEFFICIENT));
        },

        isVisible: function () { return this.xPos + this.width > 0; },

        cloneCollisionBoxes: function () {
            var boxes = this.typeConfig.collisionBoxes;
            for (var i = boxes.length - 1; i >= 0; i--) {
                this.collisionBoxes[i] = new CollisionBox(boxes[i].x, boxes[i].y, boxes[i].width, boxes[i].height);
            }
        }
    };

    Obstacle.types = [
        {
            type: 'CACTUS_SMALL', width: 17, height: 35, yPos: 105, multipleSpeed: 4, minGap: 120, minSpeed: 0,
            collisionBoxes: [new CollisionBox(0, 7, 5, 27), new CollisionBox(4, 0, 6, 34), new CollisionBox(10, 4, 7, 14)]
        },
        {
            type: 'CACTUS_LARGE', width: 25, height: 50, yPos: 90, multipleSpeed: 7, minGap: 120, minSpeed: 0,
            collisionBoxes: [new CollisionBox(0, 12, 7, 38), new CollisionBox(8, 0, 7, 49), new CollisionBox(13, 10, 10, 38)]
        },
        {
            type: 'PTERODACTYL', width: 46, height: 40, yPos: [100, 75, 50], yPosMobile: [100, 50],
            multipleSpeed: 999, minSpeed: 8.5, minGap: 150, numFrames: 2, frameRate: 1000 / 6, speedOffset: 0.8,
            collisionBoxes: [
                new CollisionBox(15, 15, 16, 5), new CollisionBox(18, 21, 24, 6),
                new CollisionBox(2, 14, 4, 3), new CollisionBox(6, 10, 4, 7), new CollisionBox(10, 8, 6, 9)
            ]
        }
    ];

    function Trex(canvas, spritePos) {
        this.canvas = canvas;
        this.canvasCtx = canvas.getContext('2d');
        this.spritePos = spritePos;
        this.xPos = 0; this.yPos = 0; this.groundYPos = 0;
        this.currentFrame = 0; this.currentAnimFrames = [];
        this.blinkDelay = 0; this.blinkCount = 0; this.animStartTime = 0;
        this.timer = 0; this.msPerFrame = 1000 / FPS;
        this.config = Trex.config;
        this.status = Trex.status.WAITING;
        this.jumping = false; this.ducking = false;
        this.jumpVelocity = 0; this.reachedMinHeight = false;
        this.speedDrop = false; this.jumpCount = 0; this.jumpspotX = 0;
        this.init();
    }

    Trex.config = {
        DROP_VELOCITY: -5, GRAVITY: 0.6, HEIGHT: 47, HEIGHT_DUCK: 25,
        INIITAL_JUMP_VELOCITY: -10, INTRO_DURATION: 1500, MAX_JUMP_HEIGHT: 30,
        MIN_JUMP_HEIGHT: 30, SPEED_DROP_COEFFICIENT: 3, SPRITE_WIDTH: 262,
        START_X_POS: 50, WIDTH: 44, WIDTH_DUCK: 59
    };

    Trex.collisionBoxes = {
        DUCKING: [new CollisionBox(1, 18, 55, 25)],
        RUNNING: [
            new CollisionBox(22, 0, 17, 16), new CollisionBox(1, 18, 30, 9),
            new CollisionBox(10, 35, 14, 8), new CollisionBox(1, 24, 29, 5),
            new CollisionBox(5, 30, 21, 4), new CollisionBox(9, 34, 15, 4)
        ]
    };

    Trex.status = { CRASHED: 'CRASHED', DUCKING: 'DUCKING', JUMPING: 'JUMPING', RUNNING: 'RUNNING', WAITING: 'WAITING' };
    Trex.BLINK_TIMING = 7000;
    Trex.animFrames = {
        WAITING: { frames: [44, 0], msPerFrame: 1000 / 3 },
        RUNNING: { frames: [88, 132], msPerFrame: 1000 / 12 },
        CRASHED: { frames: [220], msPerFrame: 1000 / 60 },
        JUMPING: { frames: [0], msPerFrame: 1000 / 60 },
        DUCKING: { frames: [264, 323], msPerFrame: 1000 / 8 }
    };

    Trex.prototype = {
        init: function () {
            this.groundYPos = Runner.defaultDimensions.HEIGHT - this.config.HEIGHT - Runner.config.BOTTOM_PAD;
            this.yPos = this.groundYPos;
            this.minJumpHeight = this.groundYPos - this.config.MIN_JUMP_HEIGHT;
            this.draw(0, 0);
            this.update(0, Trex.status.WAITING);
        },

        setJumpVelocity: function (setting) {
            this.config.INIITAL_JUMP_VELOCITY = -setting;
            this.config.DROP_VELOCITY = -setting / 2;
        },

        update: function (deltaTime, opt_status) {
            this.timer += deltaTime;
            if (opt_status) {
                this.status = opt_status;
                this.currentFrame = 0;
                this.msPerFrame = Trex.animFrames[opt_status].msPerFrame;
                this.currentAnimFrames = Trex.animFrames[opt_status].frames;
                if (opt_status == Trex.status.WAITING) {
                    this.animStartTime = getTimeStamp();
                    this.setBlinkDelay();
                }
            }
            if (this.playingIntro && this.xPos < this.config.START_X_POS) {
                this.xPos += Math.round((this.config.START_X_POS / this.config.INTRO_DURATION) * deltaTime);
            }
            if (this.status == Trex.status.WAITING) {
                this.blink(getTimeStamp());
            } else {
                this.draw(this.currentAnimFrames[this.currentFrame], 0);
            }
            if (this.timer >= this.msPerFrame) {
                this.currentFrame = this.currentFrame == this.currentAnimFrames.length - 1 ? 0 : this.currentFrame + 1;
                this.timer = 0;
            }
            if (this.speedDrop && this.yPos == this.groundYPos) {
                this.speedDrop = false;
                this.setDuck(true);
            }
        },

        draw: function (x, y) {
            var mul = IS_HIDPI ? 2 : 1;
            var isDuckDraw = this.ducking && this.status != Trex.status.CRASHED;
            var destW = isDuckDraw ? this.config.WIDTH_DUCK : this.config.WIDTH;
            if (this.ducking && this.status == Trex.status.CRASHED) this.xPos++;

            this.canvasCtx.drawImage(Runner.imageSprite,
                this.spritePos.x + x * mul, this.spritePos.y + y * mul,
                destW * mul, this.config.HEIGHT * mul,
                this.xPos, this.yPos, destW, this.config.HEIGHT);
        },

        setBlinkDelay: function () { this.blinkDelay = Math.ceil(Math.random() * Trex.BLINK_TIMING); },

        blink: function (time) {
            if (time - this.animStartTime >= this.blinkDelay) {
                this.draw(this.currentAnimFrames[this.currentFrame], 0);
                if (this.currentFrame == 1) {
                    this.setBlinkDelay();
                    this.animStartTime = time;
                    this.blinkCount++;
                }
            }
        },

        startJump: function (speed) {
            if (!this.jumping) {
                this.update(0, Trex.status.JUMPING);
                this.jumpVelocity = this.config.INIITAL_JUMP_VELOCITY - (speed / 10);
                this.jumping = true;
                this.reachedMinHeight = false;
                this.speedDrop = false;
            }
        },

        endJump: function () {
            if (this.reachedMinHeight && this.jumpVelocity < this.config.DROP_VELOCITY) {
                this.jumpVelocity = this.config.DROP_VELOCITY;
            }
        },

        updateJump: function (deltaTime) {
            var framesElapsed = deltaTime / Trex.animFrames[this.status].msPerFrame;
            this.yPos += Math.round(this.jumpVelocity * (this.speedDrop ? this.config.SPEED_DROP_COEFFICIENT : 1) * framesElapsed);
            this.jumpVelocity += this.config.GRAVITY * framesElapsed;

            if (this.yPos < this.minJumpHeight || this.speedDrop) this.reachedMinHeight = true;
            if (this.yPos < this.config.MAX_JUMP_HEIGHT || this.speedDrop) this.endJump();
            if (this.yPos > this.groundYPos) {
                this.reset();
                this.jumpCount++;
            }
            this.update(deltaTime);
        },

        setSpeedDrop: function () { this.speedDrop = true; this.jumpVelocity = 1; },

        setDuck: function (isDucking) {
            if (isDucking && this.status != Trex.status.DUCKING) {
                this.update(0, Trex.status.DUCKING);
                this.ducking = true;
            } else if (this.status == Trex.status.DUCKING) {
                this.update(0, Trex.status.RUNNING);
                this.ducking = false;
            }
        },

        reset: function () {
            this.yPos = this.groundYPos;
            this.jumpVelocity = 0;
            this.jumping = false;
            this.ducking = false;
            this.update(0, Trex.status.RUNNING);
            this.midair = false;
            this.speedDrop = false;
            this.jumpCount = 0;
        }
    };

    function DistanceMeter(canvas, spritePos, canvasWidth) {
        this.canvas = canvas;
        this.canvasCtx = canvas.getContext('2d');
        this.spritePos = spritePos;
        this.x = 0; this.y = 5;
        this.maxScore = 0; this.highScore = [];
        this.digits = []; this.acheivement = false;
        this.defaultString = ''; this.flashTimer = 0; this.flashIterations = 0;
        this.config = DistanceMeter.config;
        this.maxScoreUnits = this.config.MAX_DISTANCE_UNITS;
        this.init(canvasWidth);
    }

    DistanceMeter.dimensions = { WIDTH: 10, HEIGHT: 13, DEST_WIDTH: 11 };
    DistanceMeter.config = {
        MAX_DISTANCE_UNITS: 5, ACHIEVEMENT_DISTANCE: 100,
        COEFFICIENT: 0.025, FLASH_DURATION: 250, FLASH_ITERATIONS: 3
    };

    DistanceMeter.prototype = {
        init: function (width) {
            var maxStr = '';
            this.calcXPos(width);
            for (var i = 0; i < this.maxScoreUnits; i++) {
                this.draw(i, 0);
                this.defaultString += '0';
                maxStr += '9';
            }
            this.maxScore = parseInt(maxStr, 10);
        },

        calcXPos: function (canvasWidth) {
            this.x = canvasWidth - (DistanceMeter.dimensions.DEST_WIDTH * (this.maxScoreUnits + 1));
        },

        draw: function (digitPos, value, opt_highScore) {
            var d = DistanceMeter.dimensions;
            var mul = IS_HIDPI ? 2 : 1;
            var baseX = opt_highScore ? this.x - (this.maxScoreUnits * 2) * d.WIDTH : this.x;

            this.canvasCtx.drawImage(Runner.imageSprite,
                this.spritePos.x + d.WIDTH * value * mul, this.spritePos.y,
                d.WIDTH * mul, d.HEIGHT * mul,
                baseX + digitPos * d.DEST_WIDTH, this.y * 2, d.WIDTH, d.HEIGHT);
        },

        getActualDistance: function (distance) {
            return distance ? Math.round(distance * this.config.COEFFICIENT) : 0;
        },

        update: function (deltaTime, distance) {
            var paint = true, playSound = false;
            if (!this.acheivement) {
                distance = this.getActualDistance(distance);
                if (distance > this.maxScore && this.maxScoreUnits == this.config.MAX_DISTANCE_UNITS) {
                    this.maxScoreUnits++;
                    this.maxScore = parseInt(this.maxScore + '9', 10);
                }
                if (distance > 0) {
                    if (distance % this.config.ACHIEVEMENT_DISTANCE === 0) {
                        this.acheivement = true;
                        this.flashTimer = 0;
                        playSound = true;
                    }
                    this.digits = (this.defaultString + distance).substr(-this.maxScoreUnits).split('');
                } else {
                    this.digits = this.defaultString.split('');
                }
            } else {
                if (this.flashIterations <= this.config.FLASH_ITERATIONS) {
                    this.flashTimer += deltaTime;
                    if (this.flashTimer < this.config.FLASH_DURATION) paint = false;
                    else if (this.flashTimer > this.config.FLASH_DURATION * 2) {
                        this.flashTimer = 0;
                        this.flashIterations++;
                    }
                } else {
                    this.acheivement = false;
                    this.flashIterations = 0;
                    this.flashTimer = 0;
                }
            }
            if (paint) {
                for (var i = this.digits.length - 1; i >= 0; i--) {
                    this.draw(i, parseInt(this.digits[i], 10));
                }
            }
            this.drawHighScore();
            return playSound;
        },

        drawHighScore: function () {
            if (!this.highScore.length) return;
            this.canvasCtx.save();
            this.canvasCtx.globalAlpha = 0.85;
            for (var i = this.highScore.length - 1; i >= 0; i--) {
                var tok = this.highScore[i];
                if (tok === '') continue;
                this.draw(i, parseInt(tok, 10), true);
            }
            this.canvasCtx.restore();
        },

        setHighScore: function (distance) {
            distance = this.getActualDistance(distance);
            var str = (this.defaultString + distance).substr(-this.maxScoreUnits);
            this.highScore = ['10', '11', ''].concat(str.split(''));
        },

        reset: function () {
            this.update(0, 0);
            this.acheivement = false;
        }
    };

    function Cloud(canvas, spritePos, containerWidth) {
        this.canvas = canvas;
        this.canvasCtx = canvas.getContext('2d');
        this.spritePos = spritePos;
        this.containerWidth = containerWidth;
        this.xPos = containerWidth;
        this.yPos = getRandomNum(Cloud.config.MAX_SKY_LEVEL, Cloud.config.MIN_SKY_LEVEL);
        this.remove = false;
        this.cloudGap = getRandomNum(Cloud.config.MIN_CLOUD_GAP, Cloud.config.MAX_CLOUD_GAP);
        this.draw();
    }

    Cloud.config = { HEIGHT: 14, MAX_CLOUD_GAP: 400, MAX_SKY_LEVEL: 26, MIN_CLOUD_GAP: 100, MIN_SKY_LEVEL: 68, WIDTH: 46 };

    Cloud.prototype = {
        draw: function () {
            var mul = IS_HIDPI ? 2 : 1;
            this.canvasCtx.drawImage(Runner.imageSprite, this.spritePos.x, this.spritePos.y,
                Cloud.config.WIDTH * mul, Cloud.config.HEIGHT * mul,
                this.xPos, this.yPos, Cloud.config.WIDTH, Cloud.config.HEIGHT);
        },
        update: function (speed) {
            if (!this.remove) {
                this.xPos -= Math.ceil(speed);
                this.draw();
                if (this.xPos + Cloud.config.WIDTH <= 0) this.remove = true;
            }
        }
    };

    function NightMode(canvas, spritePos, containerWidth) {
        this.spritePos = spritePos;
        this.canvas = canvas;
        this.canvasCtx = canvas.getContext('2d');
        this.xPos = containerWidth - 50;
        this.yPos = 28;
        this.currentPhase = 0;
        this.opacity = 0;
        this.containerWidth = containerWidth;
        this.stars = [];
        this.drawStars = false;
        this.placeStars();
    }

    NightMode.config = { FADE_SPEED: 0.035, HEIGHT: 40, MOON_SPEED: 0.25, NUM_STARS: 3, STAR_SIZE: 9, STAR_SPEED: 0.3, STAR_MAX_Y: 68, WIDTH: 20 };
    NightMode.phases = [140, 120, 100, 60, 40, 20, 0];

    NightMode.prototype = {
        update: function (activated) {
            if (activated && this.opacity === 0) {
                this.currentPhase = (this.currentPhase + 1) % NightMode.phases.length;
            }
            if (activated && this.opacity < 1) {
                this.opacity = Math.min(1, this.opacity + NightMode.config.FADE_SPEED);
            } else if (!activated && this.opacity > 0) {
                this.opacity = Math.max(0, this.opacity - NightMode.config.FADE_SPEED);
            }

            if (this.opacity > 0) {
                this.xPos = this.updateXPos(this.xPos, NightMode.config.MOON_SPEED);
                if (this.drawStars) {
                    for (var i = 0; i < NightMode.config.NUM_STARS; i++) {
                        this.stars[i].x = this.updateXPos(this.stars[i].x, NightMode.config.STAR_SPEED);
                    }
                }
                this.draw();
            } else {
                this.placeStars();
            }
            this.drawStars = true;
        },

        updateXPos: function (pos, speed) {
            return pos < -NightMode.config.WIDTH ? this.containerWidth : pos - speed;
        },

        draw: function () {
            var mul = IS_HIDPI ? 2 : 1;
            var moonW = this.currentPhase == 3 ? NightMode.config.WIDTH * 2 : NightMode.config.WIDTH;
            var moonSrcX = this.spritePos.x + NightMode.phases[this.currentPhase] * mul;
            var starSrcX = (IS_HIDPI ? Runner.spriteDefinition.HDPI : Runner.spriteDefinition.LDPI).STAR.x;

            this.canvasCtx.save();
            this.canvasCtx.globalAlpha = this.opacity;
            if (this.drawStars) {
                for (var i = 0; i < NightMode.config.NUM_STARS; i++) {
                    this.canvasCtx.drawImage(Runner.imageSprite,
                        starSrcX, this.stars[i].sourceY, NightMode.config.STAR_SIZE * mul, NightMode.config.STAR_SIZE * mul,
                        Math.round(this.stars[i].x), this.stars[i].y,
                        NightMode.config.STAR_SIZE, NightMode.config.STAR_SIZE);
                }
            }
            this.canvasCtx.drawImage(Runner.imageSprite, moonSrcX, this.spritePos.y,
                moonW * mul, NightMode.config.HEIGHT * mul,
                Math.round(this.xPos), this.yPos, moonW, NightMode.config.HEIGHT);
            this.canvasCtx.restore();
        },

        placeStars: function () {
            var seg = Math.round(this.containerWidth / NightMode.config.NUM_STARS);
            var mul = IS_HIDPI ? 2 : 1;
            var baseY = (IS_HIDPI ? Runner.spriteDefinition.HDPI : Runner.spriteDefinition.LDPI).STAR.y;
            for (var i = 0; i < NightMode.config.NUM_STARS; i++) {
                this.stars[i] = {
                    x: getRandomNum(seg * i, seg * (i + 1)),
                    y: getRandomNum(4, NightMode.config.STAR_MAX_Y),
                    sourceY: baseY + NightMode.config.STAR_SIZE * mul * (i % 3)
                };
            }
        },

        reset: function () {
            this.currentPhase = 0;
            this.opacity = 0;
            this.update(false);
        }
    };

    function HorizonLine(canvas, spritePos) {
        this.spritePos = spritePos;
        this.canvas = canvas;
        this.canvasCtx = canvas.getContext('2d');
        this.dimensions = { WIDTH: 600, HEIGHT: 12, YPOS: 127 };
        var mul = IS_HIDPI ? 2 : 1;
        this.sourceDimensions = { WIDTH: 600 * mul, HEIGHT: 12 * mul };
        this.sourceXPos = [this.spritePos.x, this.spritePos.x + this.sourceDimensions.WIDTH];
        this.xPos = [0, this.dimensions.WIDTH];
        this.yPos = this.dimensions.YPOS;
        this.bumpThreshold = 0.5;
        this.draw();
    }

    HorizonLine.prototype = {
        getRandomType: function () {
            return Math.random() > this.bumpThreshold ? this.sourceDimensions.WIDTH : 0;
        },

        draw: function () {
            this.canvasCtx.drawImage(Runner.imageSprite, this.sourceXPos[0], this.spritePos.y,
                this.sourceDimensions.WIDTH, this.sourceDimensions.HEIGHT,
                this.xPos[0], this.yPos, this.dimensions.WIDTH, this.dimensions.HEIGHT);
            this.canvasCtx.drawImage(Runner.imageSprite, this.sourceXPos[1], this.spritePos.y,
                this.sourceDimensions.WIDTH, this.sourceDimensions.HEIGHT,
                this.xPos[1], this.yPos, this.dimensions.WIDTH, this.dimensions.HEIGHT);
        },

        updateXPos: function (pos, increment) {
            var line1 = pos, line2 = pos === 0 ? 1 : 0;
            this.xPos[line1] -= increment;
            this.xPos[line2] = this.xPos[line1] + this.dimensions.WIDTH;
            if (this.xPos[line1] <= -this.dimensions.WIDTH) {
                this.xPos[line1] += this.dimensions.WIDTH * 2;
                this.xPos[line2] = this.xPos[line1] - this.dimensions.WIDTH;
                this.sourceXPos[line1] = this.getRandomType() + this.spritePos.x;
            }
        },

        update: function (deltaTime, speed) {
            var increment = Math.floor(speed * (FPS / 1000) * deltaTime);
            this.updateXPos(this.xPos[0] <= 0 ? 0 : 1, increment);
            this.draw();
        },

        reset: function () {
            this.xPos[0] = 0;
            this.xPos[1] = this.dimensions.WIDTH;
        }
    };

    function Horizon(canvas, spritePos, dimensions, gapCoefficient) {
        this.canvas = canvas;
        this.canvasCtx = canvas.getContext('2d');
        this.config = Horizon.config;
        this.dimensions = dimensions;
        this.gapCoefficient = gapCoefficient;
        this.obstacles = [];
        this.obstacleHistory = [];
        this.cloudFrequency = this.config.CLOUD_FREQUENCY;
        this.spritePos = spritePos;
        this.clouds = [];
        this.cloudSpeed = this.config.BG_CLOUD_SPEED;
        this.sunX = Math.max(80, dimensions.WIDTH - 110);
        this.sunAnimTimer = 0;
        this.turfOffset = 0;
        this.init();
    }

    Horizon.config = { BG_CLOUD_SPEED: 0.2, CLOUD_FREQUENCY: 0.5, MAX_CLOUDS: 6 };

    Horizon.prototype = {
        init: function () {
            getSunFrames();
            this.addCloud();
            this.horizonLine = new HorizonLine(this.canvas, this.spritePos.HORIZON);
            this.nightMode = new NightMode(this.canvas, this.spritePos.MOON, this.dimensions.WIDTH);
        },

        drawSun: function (deltaTime, speed, nightAlpha) {
            var sunAlpha = 1 - nightAlpha;
            if (sunAlpha <= 0.01) return;

            this.sunAnimTimer += deltaTime;
            if (deltaTime > 0) {
                this.sunX -= (speed * 0.015) * (deltaTime / 16.67);
                if (this.sunX < -44) this.sunX = this.dimensions.WIDTH + 10;
            }

            var frame = ((this.sunAnimTimer / 650) | 0) & 1;
            var sunY = 14 + nightAlpha * 26;
            var ctx = this.canvasCtx;
            ctx.globalAlpha = sunAlpha;
            ctx.drawImage(getSunFrames()[frame], (this.sunX + 0.5) | 0, (sunY + 0.5) | 0);
            ctx.globalAlpha = 1;
        },

        drawGreenLand: function (deltaTime, speed, nightAlpha) {
            var w = this.dimensions.WIDTH;
            var ctx = this.canvasCtx;
            if (deltaTime > 0) {
                this.turfOffset = (this.turfOffset + Math.floor(speed * (FPS / 1000) * deltaTime)) % 48;
            }

            // Avoid per-frame lerpColor string allocations when fully day or night.
            var c0 = nightAlpha <= 0 ? LAND_DAY[0] : nightAlpha >= 1 ? LAND_NIGHT[0] : lerpColor(LAND_DAY[0], LAND_NIGHT[0], nightAlpha);
            var c1 = nightAlpha <= 0 ? LAND_DAY[1] : nightAlpha >= 1 ? LAND_NIGHT[1] : lerpColor(LAND_DAY[1], LAND_NIGHT[1], nightAlpha);
            var c2 = nightAlpha <= 0 ? LAND_DAY[2] : nightAlpha >= 1 ? LAND_NIGHT[2] : lerpColor(LAND_DAY[2], LAND_NIGHT[2], nightAlpha);
            var c3 = nightAlpha <= 0 ? LAND_DAY[3] : nightAlpha >= 1 ? LAND_NIGHT[3] : lerpColor(LAND_DAY[3], LAND_NIGHT[3], nightAlpha);

            // Layered green turf matching CSS body ground seamlessly
            ctx.fillStyle = c0;
            ctx.fillRect(0, GROUND_TOP_Y, w, 5);
            ctx.fillStyle = c1;
            ctx.fillRect(0, GROUND_TOP_Y + 5, w, 7);
            ctx.fillStyle = c2;
            ctx.fillRect(0, GROUND_TOP_Y + 12, w, this.dimensions.HEIGHT - (GROUND_TOP_Y + 12));

            // Scrolling pixel grass blades
            ctx.fillStyle = c3;
            for (var x = -this.turfOffset; x < w; x += 24) {
                ctx.fillRect(x + 4, GROUND_TOP_Y + 2, 3, 2);
                ctx.fillRect(x + 15, GROUND_TOP_Y + 6, 4, 2);
            }
        },

        update: function (deltaTime, currentSpeed, updateObstacles, showNightMode) {
            var nightAlpha = this.nightMode.opacity;
            this.drawSun(deltaTime, currentSpeed, nightAlpha);
            this.nightMode.update(showNightMode);
            this.updateClouds(deltaTime, currentSpeed);
            this.drawGreenLand(deltaTime, currentSpeed, this.nightMode.opacity);
            this.horizonLine.update(deltaTime, currentSpeed);
            if (updateObstacles) this.updateObstacles(deltaTime, currentSpeed);
        },

        updateClouds: function (deltaTime, speed) {
            var cloudSpeed = this.cloudSpeed / 1000 * deltaTime * speed;
            var numClouds = this.clouds.length;
            if (numClouds) {
                for (var i = numClouds - 1; i >= 0; i--) this.clouds[i].update(cloudSpeed);
                var last = this.clouds[numClouds - 1];
                if (numClouds < this.config.MAX_CLOUDS &&
                    (this.dimensions.WIDTH - last.xPos) > last.cloudGap &&
                    this.cloudFrequency > Math.random()) {
                    this.addCloud();
                }
                this.clouds = this.clouds.filter(function (c) { return !c.remove; });
            } else {
                this.addCloud();
            }
        },

        updateObstacles: function (deltaTime, currentSpeed) {
            var updated = this.obstacles.slice(0);
            for (var i = 0; i < this.obstacles.length; i++) {
                this.obstacles[i].update(deltaTime, currentSpeed);
                if (this.obstacles[i].remove) updated.shift();
            }
            this.obstacles = updated;

            if (this.obstacles.length > 0) {
                var last = this.obstacles[this.obstacles.length - 1];
                if (last && !last.followingObstacleCreated && last.isVisible() &&
                    (last.xPos + last.width + last.gap) < this.dimensions.WIDTH) {
                    this.addNewObstacle(currentSpeed);
                    last.followingObstacleCreated = true;
                }
            } else {
                this.addNewObstacle(currentSpeed);
            }
        },

        addNewObstacle: function (currentSpeed) {
            var obstacleType = null;
            for (var attempt = 0; attempt < 10; attempt++) {
                var cand = Obstacle.types[getRandomNum(0, Obstacle.types.length - 1)];
                if (!this.duplicateObstacleCheck(cand.type) && currentSpeed >= cand.minSpeed) {
                    obstacleType = cand;
                    break;
                }
            }
            if (!obstacleType) obstacleType = Obstacle.types[0];

            this.obstacles.push(new Obstacle(this.canvasCtx, obstacleType,
                this.spritePos[obstacleType.type], this.dimensions,
                this.gapCoefficient, currentSpeed, obstacleType.width));
            this.obstacleHistory.unshift(obstacleType.type);
            if (this.obstacleHistory.length > 1) {
                this.obstacleHistory.splice(Runner.config.MAX_OBSTACLE_DUPLICATION);
            }
        },

        duplicateObstacleCheck: function (nextType) {
            var dup = 0;
            for (var i = 0; i < this.obstacleHistory.length; i++) {
                dup = this.obstacleHistory[i] == nextType ? dup + 1 : 0;
            }
            return dup >= Runner.config.MAX_OBSTACLE_DUPLICATION;
        },

        reset: function () {
            this.obstacles = [];
            this.sunX = Math.max(80, this.dimensions.WIDTH - 110);
            this.horizonLine.reset();
            this.nightMode.reset();
        },

        addCloud: function () {
            this.clouds.push(new Cloud(this.canvas, this.spritePos.CLOUD, this.dimensions.WIDTH));
        }
    };
})();

function onDocumentLoad() {
    new Runner('.interstitial-wrapper');
    window.addEventListener('message', function (event) {
        if (event.source !== window.parent) return;
        Runner.instance_?.handleParentMessage?.(event);
    });
}

document.addEventListener('DOMContentLoaded', onDocumentLoad);
