#if WEAR_MEASURE
import Foundation
import Darwin

/// The recorder of the measure build (the `Measure` configuration of the
/// project, which sets WEAR_MEASURE). It watches the intervals `WearPerf`
/// marks with a monotonic clock, samples the memory and the processor time of
/// the process, and prints one line per value to standard output:
///
///     [wear perf] start.cold_ms=812
///     [wear perf] render.apply_ms p50=1.3 p95=2.8 n=120
///
/// Every 20th action round trip it prints the summaries so far again, with
/// `at=progress` at the end of each line, and one sample of the process, so
/// that the output holds the round trips recorded so far, also when it ends
/// before the app leaves the front.
///
/// It takes no input and prints no text that comes from the script. Release
/// and Debug builds do not compile this file's contents.
final class WearMeasure {
  /// The sampling points: this long after the first render, and when the app
  /// goes to the background.
  static let firstSampleDelay: TimeInterval = 5
  /// The number of action round trips between two progress reports.
  static let progressEvery = 20

  private static var shared: WearMeasure?

  /// Starts recording. Called once, when the process starts.
  static func install() {
    guard shared == nil else { return }
    let recorder = WearMeasure(
      clock: { DispatchTime.now().uptimeNanoseconds },
      processStart: WearMeasure.processStartUptimeNanoseconds(),
      write: { line in
        fputs("[wear perf] \(line)\n", stdout)
        fflush(stdout)
      },
      sample: WearMeasure.sampleProcess,
      afterRender: { work in DispatchQueue.main.async(execute: work) })
    shared = recorder
    // An observer that is already installed keeps receiving what this one does.
    let earlier = WearPerf.observer
    WearPerf.observer = { interval, event, id in
      earlier?(interval, event, id)
      recorder.observe(interval, event, id)
    }
    let earlierPhase = WearPerf.phaseObserver
    WearPerf.phaseObserver = { phase in
      earlierPhase?(phase)
      recorder.phaseChanged(phase)
    }
  }

  /// What a sample reads from the process.
  struct Sample {
    /// What the system charges the process with. Memory that was freed and then
    /// used again is missing from it until the system counts those pages again.
    var footprintKilobytes: Int
    /// The written pages, which hold that memory from the moment it is used.
    var dirtyKilobytes: Int
    /// The freed pages the process still maps. They fall when the system counts again.
    var reusableKilobytes: Int
    var engineKilobytes: Int
    var cpuMilliseconds: Int
  }

  private let clock: () -> UInt64
  private let processStart: UInt64
  private let write: (String) -> Void
  /// Reads the process and calls back with the values (the engine's memory
  /// is read on the engine's thread).
  private let sample: (@escaping (Sample) -> Void) -> Void
  /// Runs work once the render that is being applied is done. A sample takes
  /// about 40 ms on a watch and would otherwise be part of that render's time.
  private let afterRender: (@escaping () -> Void) -> Void
  private let lock = NSLock()
  private var begun: [UInt64: UInt64] = [:]
  private var startIntervals: [WearPerfInterval: Double] = [:]
  private var renderApply: [Double] = []
  private var actionRoundTrip: [Double] = []
  private var abandoned = 0
  private var firstSampled = false
  private var inBackground = false

  init(
    clock: @escaping () -> UInt64, processStart: UInt64, write: @escaping (String) -> Void,
    sample: @escaping (@escaping (Sample) -> Void) -> Void,
    afterRender: @escaping (@escaping () -> Void) -> Void
  ) {
    self.clock = clock
    self.processStart = processStart
    self.write = write
    self.sample = sample
    self.afterRender = afterRender
  }

  /// A begin, end or abandon of an interval, on any thread.
  func observe(_ interval: WearPerfInterval, _ event: WearPerfEvent, _ id: UInt64) {
    let now = clock()
    lock.lock()
    switch event {
    case .begin:
      begun[id] = now
      lock.unlock()
    case .abandon:
      begun[id] = nil
      abandoned += 1
      lock.unlock()
    case .end:
      let started = begun.removeValue(forKey: id) ?? now
      let milliseconds = Double(now &- started) / 1_000_000
      var lines: [String] = []
      var progress: (applies: [Double], trips: [Double], none: Int)?
      let sinceStart = Double(now &- processStart) / 1_000_000
      switch interval {
      case .startCold, .startEngine:
        // Both run from the start of the process, not from the first mark.
        lines.append("\(interval.rawValue)_ms=\(Int(sinceStart.rounded()))")
      case .startBundle, .startFirstRender:
        lines.append("\(interval.rawValue)_ms=\(Int(milliseconds.rounded()))")
      case .renderApply:
        renderApply.append(milliseconds)
      case .actionRoundTrip:
        actionRoundTrip.append(milliseconds)
        if actionRoundTrip.count % WearMeasure.progressEvery == 0 {
          progress = (renderApply, actionRoundTrip, abandoned)
        }
      }
      let first = interval == .startFirstRender && !firstSampled
      if first { firstSampled = true }
      lock.unlock()
      for line in lines { write(line) }
      if let progress = progress {
        if !progress.applies.isEmpty {
          write(WearMeasure.summary("render.apply", progress.applies) + " at=progress")
        }
        write(
          WearMeasure.summary("action.roundTrip", progress.trips)
            + " none=\(progress.none) at=progress")
        afterRender { [self] in report("progress") }
      }
      if first {
        DispatchQueue.main.asyncAfter(deadline: .now() + WearMeasure.firstSampleDelay) { [self] in
          report("first")
        }
      }
    }
  }

  /// The app's phase changed (main thread): going to the background prints
  /// the summaries and takes the second sample.
  func phaseChanged(_ phase: String) {
    lock.lock()
    let leaving = phase == "background" && !inBackground
    inBackground = phase == "background"
    lock.unlock()
    if leaving { summarize() }
  }

  private func summarize() {
    lock.lock()
    let applies = renderApply
    let trips = actionRoundTrip
    let none = abandoned
    renderApply = []
    actionRoundTrip = []
    abandoned = 0
    lock.unlock()
    if !applies.isEmpty { write(WearMeasure.summary("render.apply", applies)) }
    if !trips.isEmpty || none > 0 {
      write(WearMeasure.summary("action.roundTrip", trips) + " none=\(none)")
    }
    report("end")
  }

  /// One sample of the process, as lines with the sampling point.
  private func report(_ point: String) {
    sample { [self] value in
      write("mem.footprint_kb=\(value.footprintKilobytes) at=\(point)")
      write("mem.dirty_kb=\(value.dirtyKilobytes) at=\(point)")
      write("mem.reusable_kb=\(value.reusableKilobytes) at=\(point)")
      write("mem.engine_kb=\(value.engineKilobytes) at=\(point)")
      write("cpu.total_ms=\(value.cpuMilliseconds) at=\(point)")
    }
  }

  /// `name_ms p50=… p95=… n=…`: the nearest-rank percentiles of the values.
  static func summary(_ name: String, _ values: [Double]) -> String {
    let sorted = values.sorted()
    let rank = { (fraction: Double) -> Double in
      guard !sorted.isEmpty else { return 0 }
      return sorted[max(0, Int((fraction * Double(sorted.count)).rounded(.up)) - 1)]
    }
    return String(format: "%@_ms p50=%.1f p95=%.1f n=%d", name, rank(0.5), rank(0.95), sorted.count)
  }

  // MARK: - the process

  /// The start of this process on the clock of `clock`.
  private static func processStartUptimeNanoseconds() -> UInt64 {
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
    guard sysctl(&name, UInt32(name.count), &info, &size, nil, 0) == 0 else {
      return DispatchTime.now().uptimeNanoseconds
    }
    let started = info.kp_proc.p_un.__p_starttime
    let startSeconds = Double(started.tv_sec) + Double(started.tv_usec) / 1_000_000
    let age = max(0, Date().timeIntervalSince1970 - startSeconds)
    return DispatchTime.now().uptimeNanoseconds &- UInt64(age * 1_000_000_000)
  }

  /// The written pages of every region of the address space, in kilobytes: those
  /// in memory and those the system has compressed.
  static func dirtyKilobytes() -> Int {
    var address: vm_address_t = 0
    var size: vm_size_t = 0
    var depth: natural_t = 0
    var pages = 0
    while true {
      var region = vm_region_submap_info_data_64_t()
      var count = mach_msg_type_number_t(
        MemoryLayout<vm_region_submap_info_data_64_t>.size / MemoryLayout<natural_t>.size)
      let status = withUnsafeMutablePointer(to: &region) {
        $0.withMemoryRebound(to: Int32.self, capacity: Int(count)) {
          vm_region_recurse_64(mach_task_self_, &address, &size, &depth, $0, &count)
        }
      }
      guard status == KERN_SUCCESS else { break }
      if region.is_submap != 0 {
        depth += 1
        continue
      }
      pages += Int(region.pages_dirtied) + Int(region.pages_swapped_out)
      let next = address &+ size
      guard next > address else { break }
      address = next
    }
    return pages * Int(vm_kernel_page_size) / 1024
  }

  /// The processor time that the walks so far took, which the samples leave out (main thread).
  private static var walkNanoseconds: UInt64 = 0

  /// The memory, the engine's memory and the processor time of the process.
  private static func sampleProcess(_ done: @escaping (Sample) -> Void) {
    var vm = task_vm_info_data_t()
    var vmCount = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    _ = withUnsafeMutablePointer(to: &vm) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(vmCount)) {
        task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &vmCount)
      }
    }
    // Processor time: threads that ended, then the live ones.
    var basic = task_basic_info_data_t()
    var basicCount = mach_msg_type_number_t(MemoryLayout<task_basic_info_data_t>.size / MemoryLayout<natural_t>.size)
    _ = withUnsafeMutablePointer(to: &basic) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(basicCount)) {
        task_info(mach_task_self_, task_flavor_t(TASK_BASIC_INFO), $0, &basicCount)
      }
    }
    var times = task_thread_times_info_data_t()
    var timesCount = mach_msg_type_number_t(MemoryLayout<task_thread_times_info_data_t>.size / MemoryLayout<natural_t>.size)
    _ = withUnsafeMutablePointer(to: &times) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(timesCount)) {
        task_info(mach_task_self_, task_flavor_t(TASK_THREAD_TIMES_INFO), $0, &timesCount)
      }
    }
    let milliseconds = { (time: time_value_t) -> Int in Int(time.seconds) * 1000 + Int(time.microseconds) / 1000 }
    let cpu = milliseconds(basic.user_time) + milliseconds(basic.system_time)
      + milliseconds(times.user_time) + milliseconds(times.system_time)
    var value = Sample(
      footprintKilobytes: Int(vm.phys_footprint / 1024), dirtyKilobytes: 0,
      reusableKilobytes: Int(vm.reusable / 1024), engineKilobytes: 0,
      cpuMilliseconds: cpu - Int(walkNanoseconds / 1_000_000))
    let began = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
    value.dirtyKilobytes = dirtyKilobytes()
    walkNanoseconds += clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) &- began
    guard let runtime = WearRuntime.shared else {
      done(value)
      return
    }
    runtime.engineMemoryUsed { bytes in
      value.engineKilobytes = bytes / 1024
      done(value)
    }
  }
}
#endif
