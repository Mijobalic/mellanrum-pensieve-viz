import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass';
import { GammaCorrectionShader } from 'three/examples/jsm/shaders/GammaCorrectionShader';

// Main application class
class SpatialPensieve {
    constructor() {
        this.init();
        this.setupWebSocket();
        this.animate();
    }

    init() {
        // Scene setup
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x0a0a1a);

        // Camera setup
        this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
        this.camera.position.set(0, 50, 100);

        // Renderer setup
        this.renderer = new THREE.WebGLRenderer({ antialias: true });
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.setPixelRatio(window.devicePixelRatio);
        this.renderer.outputEncoding = THREE.sRGBEncoding;
        document.body.appendChild(this.renderer.domElement);

        // Controls
        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.05;

        // Lighting
        this.setupLights();

        // Grid helper
        const gridHelper = new THREE.GridHelper(200, 20, 0x333333, 0x333333);
        this.scene.add(gridHelper);

        // Axes helper
        const axesHelper = new THREE.AxesHelper(20);
        this.scene.add(axesHelper);

        // Post-processing
        this.composer = new EffectComposer(this.renderer);
        const renderPass = new RenderPass(this.scene, this.camera);
        this.composer.addPass(renderPass);
        const gammaPass = new ShaderPass(GammaCorrectionShader);
        this.composer.addPass(gammaPass);

        // Topography mesh placeholder
        this.topographyMesh = null;
        this.nodeMeshes = new Map();

        // Handle window resize
        window.addEventListener('resize', this.onWindowResize.bind(this));
    }

    setupLights() {
        // Ambient light
        const ambientLight = new THREE.AmbientLight(0x404040, 0.5);
        this.scene.add(ambientLight);

        // Directional light
        const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
        directionalLight.position.set(100, 200, 100);
        directionalLight.castShadow = true;
        directionalLight.shadow.mapSize.width = 2048;
        directionalLight.shadow.mapSize.height = 2048;
        directionalLight.shadow.camera.near = 0.5;
        directionalLight.shadow.camera.far = 500;
        this.scene.add(directionalLight);

        // Hemisphere light for softer lighting
        const hemiLight = new THREE.HemisphereLight(0xffffbb, 0x080820, 0.6);
        this.scene.add(hemiLight);
    }

    setupWebSocket() {
        // Initialize WebSocket connection for memory nodes
        this.ws = new WebSocket(`ws://${window.location.hostname}:3001`);

        this.ws.onopen = () => {
            console.log('WebSocket connection established');
        };

        this.ws.onmessage = (event) => {
            const data = JSON.parse(event.data);
            this.handleMemoryNode(data);
        };

        this.ws.onerror = (error) => {
            console.error('WebSocket error:', error);
        };

        this.ws.onclose = () => {
            console.log('WebSocket connection closed');
        };
    }

    handleMemoryNode(data) {
        // Process incoming memory node data
        if (data.type === 'topography') {
            this.loadTopography(data);
        } else if (data.type === 'node') {
            this.addMemoryNode(data);
        } else if (data.type === 'update') {
            this.updateMemoryNode(data);
        }
    }

    loadTopography(data) {
        // Clear existing topography if any
        if (this.topographyMesh) {
            this.scene.remove(this.topographyMesh);
            this.topographyMesh.geometry.dispose();
            this.topographyMesh.material.dispose();
        }

        // Create topography mesh from data
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.vertices, 3));
        geometry.setIndex(data.indices);
        geometry.computeVertexNormals();

        const material = new THREE.MeshStandardMaterial({
            color: 0x3498db,
            roughness: 0.7,
            metalness: 0.1,
            side: THREE.DoubleSide
        });

        this.topographyMesh = new THREE.Mesh(geometry, material);
        this.topographyMesh.receiveShadow = true;
        this.topographyMesh.castShadow = true;
        this.scene.add(this.topographyMesh);

        // Center camera on topography
        this.camera.position.set(0, data.boundingBox.max.y * 1.5, data.boundingBox.max.z * 1.5);
        this.controls.target.set(
            (data.boundingBox.min.x + data.boundingBox.max.x) / 2,
            (data.boundingBox.min.y + data.boundingBox.max.y) / 2,
            (data.boundingBox.min.z + data.boundingBox.max.z) / 2
        );
    }

    addMemoryNode(data) {
        // Remove existing node if it exists
        if (this.nodeMeshes.has(data.id)) {
            this.removeMemoryNode(data.id);
        }

        // Create node mesh
        const nodeGeometry = new THREE.SphereGeometry(data.size || 2, 16, 16);
        const nodeMaterial = new THREE.MeshStandardMaterial({
            color: new THREE.Color(data.color || 0xff6b6b),
            emissive: new THREE.Color(data.color || 0xff6b6b),
            emissiveIntensity: 0.5
        });

        const nodeMesh = new THREE.Mesh(nodeGeometry, nodeMaterial);
        nodeMesh.position.set(data.position.x, data.position.y, data.position.z);
        nodeMesh.userData = { id: data.id, type: 'memory-node' };
        nodeMesh.castShadow = true;
        nodeMesh.receiveShadow = true;

        this.scene.add(nodeMesh);
        this.nodeMeshes.set(data.id, nodeMesh);

        // Add connection line to topography if needed
        if (this.topographyMesh) {
            this.addConnectionLine(data.position);
        }
    }

    removeMemoryNode(nodeId) {
        if (this.nodeMeshes.has(nodeId)) {
            const nodeMesh = this.nodeMeshes.get(nodeId);
            this.scene.remove(nodeMesh);
            nodeMesh.geometry.dispose();
            nodeMesh.material.dispose();
            this.nodeMeshes.delete(nodeId);
        }
    }

    updateMemoryNode(data) {
        if (this.nodeMeshes.has(data.id)) {
            const nodeMesh = this.nodeMeshes.get(data.id);
            nodeMesh.position.set(data.position.x, data.position.y, data.position.z);

            if (data.color) {
                nodeMesh.material.color.set(data.color);
                nodeMesh.material.emissive.set(data.color);
            }

            if (data.size) {
                nodeMesh.geometry.dispose();
                nodeMesh.geometry = new THREE.SphereGeometry(data.size, 16, 16);
            }
        }
    }

    addConnectionLine(position) {
        // Create a simple line to connect node to topography
        const points = [
            new THREE.Vector3(position.x, position.y, position.z),
            new THREE.Vector3(position.x, 0, position.z)
        ];

        const lineGeometry = new THREE.BufferGeometry().setFromPoints(points);
        const lineMaterial = new THREE.LineBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.3
        });

        const line = new THREE.Line(lineGeometry, lineMaterial);
        this.scene.add(line);

        // Remove line after animation
        setTimeout(() => {
            this.scene.remove(line);
            lineGeometry.dispose();
            lineMaterial.dispose();
        }, 3000);
    }

    onWindowResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.composer.setSize(window.innerWidth, window.innerHeight);
    }

    animate() {
        requestAnimationFrame(this.animate.bind(this));
        this.controls.update();
        this.composer.render();
    }
}

// Initialize the application
new SpatialPensieve();
