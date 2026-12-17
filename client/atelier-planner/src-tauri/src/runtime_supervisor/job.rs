#[cfg(target_os = "windows")]
mod win_job {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: i32 = 9;
    const JOB_OBJECT_LIMIT_JOB_MEMORY: u32 = 0x0200;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x2000;

    #[repr(C)]
    #[derive(Default)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(lp_job_attributes: *mut c_void, lp_name: *const u16) -> *mut c_void;
        fn SetInformationJobObject(
            h_job: *mut c_void,
            info_class: i32,
            info: *const c_void,
            info_len: u32,
        ) -> i32;
        fn AssignProcessToJobObject(h_job: *mut c_void, h_process: *mut c_void) -> i32;
        fn TerminateJobObject(h_job: *mut c_void, exit_code: u32) -> i32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
        fn GetLastError() -> u32;
    }

    /// RAII Windows Job Object handle configured with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`
    /// and never enabling `JOB_OBJECT_LIMIT_BREAKAWAY_OK` or `SILENT_BREAKAWAY_OK`.
    pub struct JobHandle(*mut c_void);

    // SAFETY: Windows Job kernel handles are reference-counted and safe to move across threads when guarded by a mutex or owned uniquely.
    unsafe impl Send for JobHandle {}

    impl Drop for JobHandle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    TerminateJobObject(self.0, 1);
                    CloseHandle(self.0);
                }
                self.0 = std::ptr::null_mut();
            }
        }
    }

    impl JobHandle {
        pub fn create_kill_on_close(job_memory_limit_bytes: Option<usize>) -> Result<Self, String> {
            let handle = unsafe { CreateJobObjectW(std::ptr::null_mut(), std::ptr::null()) };
            if handle.is_null() {
                let err = unsafe { GetLastError() };
                return Err(format!("CreateJobObjectW failed (Win32 error {err})"));
            }

            let mut info = JobObjectExtendedLimitInformation::default();
            info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if let Some(mem_bytes) = job_memory_limit_bytes {
                info.basic_limit_information.limit_flags |= JOB_OBJECT_LIMIT_JOB_MEMORY;
                info.job_memory_limit = mem_bytes;
            }

            let ok = unsafe {
                SetInformationJobObject(
                    handle,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                    &info as *const _ as *const c_void,
                    std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
                )
            };
            if ok == 0 {
                let err = unsafe { GetLastError() };
                unsafe { CloseHandle(handle) };
                return Err(format!("SetInformationJobObject failed (Win32 error {err})"));
            }

            Ok(Self(handle))
        }

        pub fn assign_process_raw(&self, process_handle: *mut c_void) -> Result<(), String> {
            if self.0.is_null() || process_handle.is_null() {
                return Err("Cannot assign invalid process or Job handle".to_string());
            }
            let assigned = unsafe { AssignProcessToJobObject(self.0, process_handle) };
            if assigned == 0 {
                let err = unsafe { GetLastError() };
                return Err(format!("AssignProcessToJobObject failed (Win32 error {err})"));
            }
            Ok(())
        }

        pub fn terminate(&self, exit_code: u32) -> Result<(), String> {
            if self.0.is_null() {
                return Ok(());
            }
            let ok = unsafe { TerminateJobObject(self.0, exit_code) };
            if ok == 0 {
                let err = unsafe { GetLastError() };
                return Err(format!("TerminateJobObject failed (Win32 error {err})"));
            }
            Ok(())
        }
    }

    pub fn bind_child_kill_on_close(child: &Child) -> Option<JobHandle> {
        let job = JobHandle::create_kill_on_close(None).ok()?;
        job.assign_process_raw(child.as_raw_handle()).ok()?;
        Some(job)
    }

    const TH32CS_SNAPPROCESS: u32 = 0x00000002;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }

    #[repr(C)]
    #[derive(Default)]
    struct ProcessMemoryCounters {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> *mut c_void;
        fn Process32FirstW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> *mut c_void;
        fn K32GetProcessMemoryInfo(
            h_process: *mut c_void,
            ppsmem_counters: *mut ProcessMemoryCounters,
            cb: u32,
        ) -> i32;
    }

    fn query_process_rss_bytes(pid: u32) -> Option<u64> {
        let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if h.is_null() {
            return None;
        }
        let mut pmc = ProcessMemoryCounters {
            cb: std::mem::size_of::<ProcessMemoryCounters>() as u32,
            ..Default::default()
        };
        let ok = unsafe { K32GetProcessMemoryInfo(h, &mut pmc, pmc.cb) };
        unsafe { CloseHandle(h) };
        if ok != 0 {
            Some(pmc.working_set_size as u64)
        } else {
            None
        }
    }

    pub fn collect_process_tree_entries(root_pid: u32) -> Vec<(u32, u32, String, Option<u64>)> {
        if root_pid == 0 {
            return Vec::new();
        }
        let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if snap.is_null() || snap as isize == -1 {
            return Vec::new();
        }
        let mut all = Vec::new();
        let mut entry = ProcessEntry32W {
            dw_size: std::mem::size_of::<ProcessEntry32W>() as u32,
            cnt_usage: 0,
            th32_process_id: 0,
            th32_default_heap_id: 0,
            th32_module_id: 0,
            cnt_threads: 0,
            th32_parent_process_id: 0,
            pc_pri_class_base: 0,
            dw_flags: 0,
            sz_exe_file: [0; 260],
        };
        if unsafe { Process32FirstW(snap, &mut entry) } != 0 {
            loop {
                let end = entry
                    .sz_exe_file
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.sz_exe_file.len());
                let name = String::from_utf16_lossy(&entry.sz_exe_file[..end]);
                all.push((entry.th32_process_id, entry.th32_parent_process_id, name));
                if unsafe { Process32NextW(snap, &mut entry) } == 0 {
                    break;
                }
            }
        }
        unsafe { CloseHandle(snap) };

        let mut included = std::collections::HashSet::new();
        included.insert(root_pid);
        let mut changed = true;
        while changed {
            changed = false;
            for (pid, ppid, _) in &all {
                if included.contains(ppid) && included.insert(*pid) {
                    changed = true;
                }
            }
        }

        all.into_iter()
            .filter(|(pid, _, _)| included.contains(pid))
            .map(|(pid, ppid, name)| (pid, ppid, name, query_process_rss_bytes(pid)))
            .collect()
    }
}

#[cfg(not(target_os = "windows"))]
mod win_job {
    use std::ffi::c_void;
    use std::process::Child;

    pub struct JobHandle;

    impl JobHandle {
        pub fn create_kill_on_close(_job_memory_limit_bytes: Option<usize>) -> Result<Self, String> {
            Ok(Self)
        }
        pub fn assign_process_raw(&self, _process_handle: *mut c_void) -> Result<(), String> {
            Ok(())
        }
        pub fn terminate(&self, _exit_code: u32) -> Result<(), String> {
            Ok(())
        }
    }

    pub fn bind_child_kill_on_close(_child: &Child) -> Option<JobHandle> {
        None
    }

    pub fn collect_process_tree_entries(_root_pid: u32) -> Vec<(u32, u32, String, Option<u64>)> {
        Vec::new()
    }
}

pub use win_job::{bind_child_kill_on_close, collect_process_tree_entries, JobHandle};
