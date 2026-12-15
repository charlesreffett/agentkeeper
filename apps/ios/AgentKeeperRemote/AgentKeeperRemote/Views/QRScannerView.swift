import AVFoundation
import SwiftUI

struct PairingScannerView: View {
    let onScan: (PairingLink) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var access = AVCaptureDevice.authorizationStatus(for: .video)
    @State private var unrecognized = false

    var body: some View {
        NavigationStack {
            Group {
                switch access {
                case .authorized:
                    QRCaptureView { text in
                        guard let link = PairingLink(text) else {
                            unrecognized = true
                            return false
                        }
                        onScan(link)
                        dismiss()
                        return true
                    }
                    .ignoresSafeArea(edges: .bottom)
                    .overlay(alignment: .bottom) {
                        Text(unrecognized
                             ? "That isn't an AgentKeeper pairing code."
                             : "Scan the code shown in AgentKeeper under Settings, Sharing & access.")
                            .font(.footnote)
                            .multilineTextAlignment(.center)
                            .padding()
                            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
                            .padding()
                    }
                case .notDetermined:
                    ProgressView()
                default:
                    ContentUnavailableView(
                        "Camera access is off",
                        systemImage: "camera",
                        description: Text("Allow camera access in the Settings app, or enter the address and token by hand.")
                    )
                }
            }
            .navigationTitle("Scan pairing code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
        }
        .task {
            guard access == .notDetermined else { return }
            _ = await AVCaptureDevice.requestAccess(for: .video)
            access = AVCaptureDevice.authorizationStatus(for: .video)
        }
    }
}

private struct QRCaptureView: UIViewControllerRepresentable {
    /// Returns true once a code is accepted, which ends scanning.
    let onCode: (String) -> Bool

    func makeUIViewController(context: Context) -> QRCaptureController { QRCaptureController(onCode: onCode) }
    func updateUIViewController(_ controller: QRCaptureController, context: Context) {}
}

private final class QRCaptureController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let onCode: (String) -> Bool
    private let capture = AVCaptureSession()
    private let queue = DispatchQueue(label: "com.agentkeeper.remote.scanner")
    private lazy var preview = AVCaptureVideoPreviewLayer(session: capture)
    private var finished = false

    init(onCode: @escaping (String) -> Bool) {
        self.onCode = onCode
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        let output = AVCaptureMetadataOutput()
        guard let camera = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: camera),
              capture.canAddInput(input), capture.canAddOutput(output) else { return }
        capture.addInput(input)
        capture.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        output.metadataObjectTypes = [.qr]
        preview.videoGravity = .resizeAspectFill
        view.layer.addSublayer(preview)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview.frame = view.bounds
    }

    // Starting and stopping capture blocks, so both stay off the main thread.
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        queue.async { [capture] in capture.startRunning() }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        queue.async { [capture] in capture.stopRunning() }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard !finished, let code = objects.first as? AVMetadataMachineReadableCodeObject, let text = code.stringValue else { return }
        finished = onCode(text)
    }
}
