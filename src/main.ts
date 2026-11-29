import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { NetworkManager } from './networkManager';
import { SimulationSettings } from './settings';
import { GalaxyGlowLayer } from './galaxyGlow';

/**
 * Main application entry point
 */
class CosmicNetworkSimulator {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;
  private networkManager: NetworkManager;
  private clock: THREE.Clock;
  private isPaused: boolean;
  private timeScale: number;
  private showWaves: boolean;
  private showSupernovae: boolean;
  private flashOverlay: HTMLDivElement;
  private hasSimulationStarted: boolean;
  
  // Performance: Cache DOM elements instead of querying every frame
  private statsElements = {
    starCount: null as HTMLElement | null,
    activeStars: null as HTMLElement | null,
    waveCount: null as HTMLElement | null,
    connectionCount: null as HTMLElement | null,
    cameraPos: null as HTMLElement | null,
    simPausedRow: null as HTMLElement | null,
    simPaused: null as HTMLElement | null
  };
  private lastStatsUpdate: number = 0;
  private statsUpdateInterval: number = 0.25; // Update 4 times per second instead of 60
  private validationSetup: boolean = false; // Track if validation listeners are attached
  private galaxyGlow: GalaxyGlowLayer | null = null;
  private backgroundStars: THREE.Points | null = null;
  // View the camera was preset for, so Reset only reframes on a view switch
  private lastCatalogView: boolean = false;

  constructor() {
    this.clock = new THREE.Clock();
    this.isPaused = true;
    this.timeScale = 1.0;
    this.showWaves = true;
    this.showSupernovae = true;
    this.hasSimulationStarted = false;
    // Boot applies saved settings (same contract as Reset), so e.g. the
    // catalog view persists across app restarts.
    const bootSettings = SimulationSettings.load();
    bootSettings.sanitize();
    this.scene = this.createScene(bootSettings);
    this.camera = this.createCamera(bootSettings);
    this.renderer = this.createRenderer();
    this.controls = this.createControls(bootSettings);
    this.networkManager = new NetworkManager(this.scene, bootSettings);

    // Create flash overlay
    this.flashOverlay = this.createFlashOverlay();

    // Set supernova callback
    this.networkManager.onSupernovaFlash = () => this.triggerFlash();

    this.setupLighting();
    // Generate galaxies and dust using settings
    this.networkManager.initializeGalaxy();
    this.networkManager.generateDustClouds(this.networkManager.settings.initialDustCloudCount);
    this.rebuildGalaxyGlow();
    // Position the camera for the active view (catalog group or procedural arm)
    this.lastCatalogView = bootSettings.catalogView;
    this.applyViewCameraPreset(bootSettings.catalogView);

    this.setupControls();
    this.cacheStatsElements();
    window.addEventListener('resize', () => this.onWindowResize());
    this.animate();
  }
  
  private cacheStatsElements(): void {
    this.statsElements.starCount = document.getElementById('star-count');
    this.statsElements.activeStars = document.getElementById('active-stars');
    this.statsElements.waveCount = document.getElementById('wave-count');
    this.statsElements.connectionCount = document.getElementById('connection-count');
    this.statsElements.cameraPos = document.getElementById('camera-pos');
    this.statsElements.simPausedRow = document.getElementById('sim-paused-row');
    this.statsElements.simPaused = document.getElementById('sim-paused');
  }

  private createScene(settings: SimulationSettings): THREE.Scene {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000510);

    // Add starfield background from the boot settings
    this.addStarField(scene, settings);

    return scene;
  }

  private addStarField(scene: THREE.Scene, settings: SimulationSettings): void {
    const starCount = settings.backgroundStarCount;
    const positions = new Float32Array(starCount * 3);

    for (let i = 0; i < starCount * 3; i++) {
      positions[i] = (Math.random() - 0.5) * settings.backgroundStarSpread;
    }

    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const starMaterial = new THREE.PointsMaterial({
      color: 0xffffff,
      size: settings.backgroundStarSize,
      transparent: true,
      opacity: settings.backgroundStarOpacity
    });

    this.backgroundStars = new THREE.Points(starGeometry, starMaterial);
    scene.add(this.backgroundStars);
  }

  /**
   * Rebuild the background starfield with the given settings (called on reset,
   * since settings changes only apply then).
   */
  private rebuildBackgroundStars(settings: SimulationSettings): void {
    if (this.backgroundStars) {
      this.scene.remove(this.backgroundStars);
      this.backgroundStars.geometry.dispose();
      (this.backgroundStars.material as THREE.PointsMaterial).dispose();
    }
    this.addStarField(this.scene, settings);
  }

  private createCamera(settings: SimulationSettings): THREE.PerspectiveCamera {
    const camera = new THREE.PerspectiveCamera(
      settings.cameraFOV,
      window.innerWidth / window.innerHeight,
      settings.cameraNear,
      settings.cameraFar
    );
    // Initial position will be set after galaxy generation
    camera.position.set(185, 90, 125);
    camera.lookAt(185, 0, 125);
    return camera;
  }

  private createRenderer(): THREE.WebGLRenderer {
    const canvas = document.getElementById('canvas') as HTMLCanvasElement;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    return renderer;
  }

  private createControls(settings: SimulationSettings): OrbitControls {
    const controls = new OrbitControls(this.camera, this.renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = settings.controlsDampingFactor;
    controls.minDistance = settings.controlsMinDistance;
    controls.maxDistance = settings.controlsMaxDistance;
    controls.target.set(185, 0, 125);
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.keyPanSpeed = settings.controlsKeyPanSpeed;
    controls.keys = {
      LEFT: 'KeyA',
      UP: 'KeyW',
      RIGHT: 'KeyD',
      BOTTOM: 'KeyS'
    };
    controls.listenToKeyEvents(window);
    return controls;
  }

  private setupLighting(): void {
    const ambientLight = new THREE.AmbientLight(0x404040, 1);
    this.scene.add(ambientLight);
  }

  private createFlashOverlay(): HTMLDivElement {
    const overlay = document.createElement('div');
    overlay.style.position = 'fixed';
    overlay.style.top = '0';
    overlay.style.left = '0';
    overlay.style.width = '100%';
    overlay.style.height = '100%';
    overlay.style.backgroundColor = 'white';
    overlay.style.opacity = '0';
    overlay.style.pointerEvents = 'none';
    overlay.style.zIndex = '9999';
    overlay.style.transition = 'opacity 0.05s';
    document.body.appendChild(overlay);
    return overlay;
  }

  private triggerFlash(): void {
    if (!this.showSupernovae) return;
    
    // Instant bright flash
    this.flashOverlay.style.opacity = '1';
    
    // Fade out over 200ms
    setTimeout(() => {
      this.flashOverlay.style.transition = 'opacity 0.2s';
      this.flashOverlay.style.opacity = '0';
      
      // Reset transition
      setTimeout(() => {
        this.flashOverlay.style.transition = 'opacity 0.05s';
      }, 200);
    }, 50);
  }

  private setupControls(): void {
    // Pause/Play button
    const playPauseBtn = document.getElementById('play-pause-btn');
    if (playPauseBtn) {
      playPauseBtn.textContent = this.isPaused ? '▶️ Start' : '⏸️ Pause';
      playPauseBtn.addEventListener('click', () => {
        this.isPaused = !this.isPaused;
        playPauseBtn.textContent = this.isPaused ? '▶️ Start' : '⏸️ Pause';
      });
    }

    // Reset button
    const resetBtn = document.getElementById('reset-btn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        this.resetSimulation();
      });
    }

    // Speed slider
    const speedSlider = document.getElementById('speed-slider') as HTMLInputElement;
    const speedValue = document.getElementById('speed-value');
    if (speedSlider && speedValue) {
      speedSlider.addEventListener('input', () => {
        this.timeScale = parseFloat(speedSlider.value);
        speedValue.textContent = this.timeScale.toFixed(1);
      });
    }

    // Toggle waves button
    const toggleWavesBtn = document.getElementById('toggle-waves-btn');
    if (toggleWavesBtn) {
      toggleWavesBtn.addEventListener('click', () => {
        this.showWaves = !this.showWaves;
        this.networkManager.showWaves = this.showWaves; // Update NetworkManager state
        toggleWavesBtn.textContent = this.showWaves ? '👁️ Hide Waves' : '👁️ Show Waves';
        this.updateWaveVisibility();
      });
    }

    // Toggle supernovae button
    const toggleSupernovaeBtn = document.getElementById('toggle-supernovae-btn');
    if (toggleSupernovaeBtn) {
      toggleSupernovaeBtn.addEventListener('click', () => {
        this.showSupernovae = !this.showSupernovae;
        toggleSupernovaeBtn.textContent = this.showSupernovae ? '✨ Hide Supernovae' : '✨ Show Supernovae';
      });
    }
    
    // Settings button and modal
    this.setupSettingsModal();
  }
  
  private setupSettingsModal(): void {
    const modal = document.getElementById('settings-modal');
    const settingsBtn = document.getElementById('settings-btn');
    const closeBtn = document.querySelector('.close-btn');
    const cancelBtn = document.getElementById('settings-cancel-btn');
    const saveBtn = document.getElementById('settings-save-btn');
    const resetBtn = document.getElementById('settings-reset-btn');
    
    if (!modal || !settingsBtn) return;
    
    // Open modal
    settingsBtn.addEventListener('click', () => {
      this.loadSettingsIntoModal();
      this.setupRealTimeValidation(); // Setup validation when modal opens
      modal.style.display = 'block';
    });
    
    // Close modal handlers
    const closeModal = () => {
      modal.style.display = 'none';
    };
    
    closeBtn?.addEventListener('click', closeModal);
    cancelBtn?.addEventListener('click', closeModal);
    
    // Click outside modal to close
    window.addEventListener('click', (event) => {
      if (event.target === modal) {
        closeModal();
      }
    });
    
    // Save button
    saveBtn?.addEventListener('click', () => {
      // First check if any fields have validation errors
      if (!this.checkAllFieldsValid()) {
        alert('⚠️ Please fix all validation errors (red fields) before saving.');
        return;
      }
      
      const errors = this.saveSettingsFromModal();
      if (errors.length > 0) {
        // Show validation errors - do NOT close modal
        const errorMsg = errors.map(e => `• ${e.field}: ${e.error}`).join('\n');
        alert(`⚠️ Validation errors:\n\n${errorMsg}\n\nPlease correct the values and try again.`);
      } else {
        alert('✅ Settings saved! Changes will apply on next Reset.');
        closeModal();
      }
    });
    
    // Reset to defaults
    resetBtn?.addEventListener('click', () => {
      if (confirm('Reset all settings to default values?')) {
        const settings = new SimulationSettings();
        settings.save();
        this.loadSettingsIntoModal();
        this.clearValidationErrors();
        
        // Clear real-time validation styling from all inputs
        const inputs = document.querySelectorAll('.settings-section input[type="number"]') as NodeListOf<HTMLInputElement>;
        inputs.forEach(input => {
          input.style.borderColor = '';
          input.style.backgroundColor = '';
          input.removeAttribute('data-invalid');
        });
        
        // Show success message after DOM updates
        setTimeout(() => alert('✅ Settings reset to defaults!'), 0);
      }
    });
  }
  
  private setupRealTimeValidation(): void {
    // Only setup once to prevent duplicate listeners
    if (this.validationSetup) return;
    this.validationSetup = true;
    
    const settings = new SimulationSettings();
    
    // Get all settings input fields
    for (const key in settings) {
      if (settings.hasOwnProperty(key)) {
        const input = document.getElementById(`set-${key}`) as HTMLInputElement;
        if (input && input.type === 'number') {
          // Validate on input change (as user types)
          input.addEventListener('input', () => this.validateInput(input));
          // Also validate on blur (when field loses focus)
          input.addEventListener('blur', () => this.validateInput(input));
        }
      }
    }
  }
  
  private validateInput(input: HTMLInputElement): void {
    const value = parseFloat(input.value);
    const min = input.min ? parseFloat(input.min) : -Infinity;
    const max = input.max ? parseFloat(input.max) : Infinity;
    
    // Check if value is invalid (empty, NaN, or out of range)
    const isEmpty = input.value.trim() === '';
    const isInvalid = isEmpty || isNaN(value) || value < min || value > max;
    
    // Apply or remove error styling
    if (isInvalid) {
      input.style.borderColor = '#ff4444';
      input.style.backgroundColor = 'rgba(255, 68, 68, 0.1)';
      input.setAttribute('data-invalid', 'true');
    } else {
      input.style.borderColor = '';
      input.style.backgroundColor = '';
      input.removeAttribute('data-invalid');
    }
  }
  
  private checkAllFieldsValid(): boolean {
    const settings = new SimulationSettings();
    
    // Check all number input fields
    for (const key in settings) {
      if (settings.hasOwnProperty(key)) {
        const input = document.getElementById(`set-${key}`) as HTMLInputElement;
        if (input && input.type === 'number' && !input.readOnly) {
          // Validate the field
          this.validateInput(input);
          
          // Check if it's marked as invalid
          if (input.getAttribute('data-invalid') === 'true') {
            return false;
          }
        }
      }
    }
    
    return true;
  }
  
  private loadSettingsIntoModal(): void {
    const settings = SimulationSettings.load();
    
    // Clear previous validation errors
    this.clearValidationErrors();
    
    // Load all settings into input fields
    for (const key in settings) {
      if (settings.hasOwnProperty(key)) {
        const input = document.getElementById(`set-${key}`) as HTMLInputElement;
        if (input) {
          const value = (settings as unknown as Record<string, string | number | boolean>)[key];

          if (input.type === 'checkbox') {
            input.checked = value === true;
          } else if (typeof value === 'number' || typeof value === 'string') {
            if (input.type === 'color') {
              input.value = value.toString();
            } else {
              input.value = value.toString();
            }
          } else if (value != null) {
            // Log if we encounter a non-primitive property with an input field
            console.warn(`Settings: Skipping complex property "${key}" (type: ${typeof value})`);
          }
        }
      }
    }
    
    // Manually load computed getter properties that don't show up in hasOwnProperty
    const maxConnDistInput = document.getElementById('set-maxConnectionDistance') as HTMLInputElement;
    if (maxConnDistInput) {
      maxConnDistInput.value = settings.maxConnectionDistance.toFixed(2);
    }
  }
  
  private saveSettingsFromModal(): { field: string; error: string }[] {
    const settings = new SimulationSettings();
    
    // Read all values from input fields
    for (const key in settings) {
      if (settings.hasOwnProperty(key)) {
        const input = document.getElementById(`set-${key}`) as HTMLInputElement;
        if (input) {
          if (input.type === 'checkbox') {
            (settings as unknown as Record<string, string | number | boolean>)[key] = input.checked;
          } else {
            const value = input.type === 'color' ? input.value : parseFloat(input.value);
            (settings as unknown as Record<string, string | number>)[key] = value;
          }
        }
      }
    }
    
    // Validate settings
    const errors = settings.validate();
    
    // Highlight invalid fields
    this.highlightValidationErrors(errors);
    
    // Only save if validation passes
    if (errors.length === 0) {
      settings.save();
    }
    
    return errors;
  }

  private clearValidationErrors(): void {
    const inputs = document.querySelectorAll('.settings-section input');
    inputs.forEach(input => {
      input.classList.remove('validation-error');
    });
  }

  private highlightValidationErrors(errors: { field: string; error: string }[]): void {
    // Clear previous errors
    this.clearValidationErrors();
    
    // Highlight fields with errors
    errors.forEach(error => {
      const input = document.getElementById(`set-${error.field}`) as HTMLInputElement;
      if (input) {
        input.classList.add('validation-error');
      }
    });
  }

  private updateStats(): void {
    const stats = this.networkManager.getStats();
    
    if (this.statsElements.starCount) 
      this.statsElements.starCount.textContent = stats.starCount.toString();
    if (this.statsElements.activeStars) 
      this.statsElements.activeStars.textContent = stats.activeStars.toString();
    if (this.statsElements.waveCount) 
      this.statsElements.waveCount.textContent = stats.waveCount.toString();
    if (this.statsElements.connectionCount) 
      this.statsElements.connectionCount.textContent = stats.connectionCount.toString();
    if (this.statsElements.cameraPos) {
      const pos = this.camera.position;
      this.statsElements.cameraPos.textContent = `${Math.round(pos.x)}, ${Math.round(pos.y)}, ${Math.round(pos.z)}`;
    }
    if (this.statsElements.simPausedRow && this.statsElements.simPaused) {
      this.statsElements.simPaused.textContent = stats.pausedGalaxies.toString();
      this.statsElements.simPausedRow.hidden = stats.pausedGalaxies === 0;
    }
  }

  private updateWaveVisibility(): void {
    this.networkManager.radioWaves.forEach(wave => {
      wave.setVisible(this.showWaves);
    });
  }

  /**
   * Rebuild the far-zoom galaxy glow sprites from the current galaxies.
   * Called after galaxy (re)generation; sprites are created once here, never
   * per frame.
   */
  private rebuildGalaxyGlow(): void {
    this.galaxyGlow?.dispose();
    this.galaxyGlow = new GalaxyGlowLayer(
      this.scene,
      this.networkManager.getGalaxies(),
      this.networkManager.settings
    );
  }

  private animate(): void {
    requestAnimationFrame(() => this.animate());

    const deltaTime = this.clock.getDelta();
    
    // Update simulation with time scaling and pause control
    if (!this.isPaused) {
      this.networkManager.update(deltaTime * this.timeScale, this.camera, this.timeScale);
      
      const stats = this.networkManager.getStats();
      
      // Track if simulation has actually started (at least 5 active civilizations)
      if (!this.hasSimulationStarted && stats.activeStars >= 5) {
        this.hasSimulationStarted = true;
      }
      
      // Auto-pause when simulation ends (≤1 active star after having started)
      if (this.hasSimulationStarted && stats.activeStars <= 1) {
        this.isPaused = true;
        const playPauseBtn = document.getElementById('play-pause-btn');
        if (playPauseBtn) {
          playPauseBtn.textContent = '🏁 Ended';
        }
        const activeStarsEl = document.getElementById('active-stars');
        if (activeStarsEl && activeStarsEl.parentElement) {
          activeStarsEl.parentElement.style.color = '#ff6b6b';
        }
      }
      
      // Update stats display at reduced frequency (4Hz instead of 60Hz)
      this.lastStatsUpdate += deltaTime * this.timeScale;
      if (this.lastStatsUpdate >= this.statsUpdateInterval) {
        this.updateStats();
        this.lastStatsUpdate = 0;
      }
    } else {
      // Update stats once when paused
      this.updateStats();
    }
    
    // Update controls
    this.controls.update();

    // Far-zoom galaxy glow sprites (visibility only; no allocations)
    this.galaxyGlow?.update(this.camera);

    // Connection-line pixel cull (visibility only): must run outside the
    // pause gate so lines also hide while paused or after the sim ended.
    this.networkManager.updateConnectionLod(this.camera);

    // Render
    this.renderer.render(this.scene, this.camera);
  }

  private resetSimulation(): void {
    // Saved settings are the source on reset: the modal only writes to
    // localStorage, so without reloading them here "apply on next Reset"
    // would never happen. A fresh NetworkManager rebuilds the spatial grids
    // so derived cell sizes match the new values.
    const saved = SimulationSettings.load();
    saved.sanitize();
    // Remove the outgoing simulation's objects from the scene before it is
    // replaced, otherwise every Reset would stack a second frozen simulation.
    this.networkManager.reset();
    this.networkManager = new NetworkManager(this.scene, saved);
    this.networkManager.onSupernovaFlash = () => this.triggerFlash();
    // Preserve the waves toggle across the instance swap
    this.networkManager.showWaves = this.showWaves;

    // Reapply camera and controls parameters that were set from settings at boot
    this.camera.fov = saved.cameraFOV;
    this.camera.near = saved.cameraNear;
    this.camera.far = saved.cameraFar;
    this.camera.updateProjectionMatrix();
    this.controls.dampingFactor = saved.controlsDampingFactor;
    this.controls.minDistance = saved.controlsMinDistance;
    this.controls.maxDistance = saved.controlsMaxDistance;

    // Rebuild the background starfield with the new settings
    this.rebuildBackgroundStars(saved);

    // Reinitialize galaxy using the saved settings
    this.networkManager.initializeGalaxy();
    this.networkManager.generateDustClouds(saved.initialDustCloudCount);
    this.rebuildGalaxyGlow();

    // On a view switch (procedural <-> catalog), move the camera to a preset
    // that frames the new content; within the same view, keep the camera.
    if (saved.catalogView !== this.lastCatalogView) {
      this.applyViewCameraPreset(saved.catalogView);
      this.lastCatalogView = saved.catalogView;
    }

    // Reset clock and flags
    this.clock = new THREE.Clock();
    this.hasSimulationStarted = false;
    
    // Pause after reset
    this.isPaused = true;
    const playPauseBtn = document.getElementById('play-pause-btn');
    if (playPauseBtn) {
      playPauseBtn.textContent = '▶️ Start';
    }
    
    // Restore active stars color
    const activeStarsEl = document.getElementById('active-stars');
    if (activeStarsEl && activeStarsEl.parentElement) {
      activeStarsEl.parentElement.style.color = '';
    }
  }

  private onWindowResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  /**
   * Camera preset giving a filled boot image in both views (issue #31):
   * looking straight down at the reference galaxy's arm (config 0, the MW in
   * catalog view). Procedural uses cameraInitialHeight (0.3x radius, inside
   * the dense disk); catalog needs a higher vantage — 2x the MW radius —
   * because the sparser real-scale disk shows no structure from within.
   */
  private applyViewCameraPreset(catalogView: boolean): void {
    const height = catalogView
      ? this.networkManager.referenceRadius * 2
      : this.networkManager.settings.cameraInitialHeight;
    const armPos = this.networkManager.getArmPosition?.(0, 0, this.networkManager.settings.cameraInitialArmPosition);
    if (armPos) {
      this.camera.position.set(armPos.x, height, armPos.z);
      this.controls.target.set(armPos.x, 0, armPos.z);
    }
    this.camera.lookAt(this.controls.target);
    this.controls.update();
  }
}

// Start simulation directly
new CosmicNetworkSimulator();
