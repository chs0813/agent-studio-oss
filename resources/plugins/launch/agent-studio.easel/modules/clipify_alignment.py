"""Estimate original FFT working arrays before loading a supplied raw PCM window."""
import ctypes
from pathlib import Path
import re
import subprocess
import sys


def capacity():
    if sys.platform == 'darwin':
        pressure = subprocess.check_output(
            ['/usr/sbin/sysctl', '-n', 'kern.memorystatus_vm_pressure_level'], text=True).strip()
        if pressure != '1':
            raise ValueError('Clipify FFT deferred: host memory pressure is not normal')
        report = subprocess.check_output(['/usr/bin/vm_stat'], text=True)
        page_size = int(re.search(r'page size of (\d+) bytes', report).group(1))
        pages = sum(int(re.search(r'Pages ' + kind + r':\s+(\d+)', report).group(1))
                    for kind in ['free', 'inactive'])
        return pages * page_size, 'normal'
    if sys.platform == 'win32':
        class MemoryStatus(ctypes.Structure):
            _fields_ = [('length', ctypes.c_uint32), ('load', ctypes.c_uint32)] + [
                (name, ctypes.c_uint64) for name in ['totalPhys', 'availPhys', 'totalPage',
                    'availPage', 'totalVirtual', 'availVirtual', 'availExtended']]
        status = MemoryStatus()
        status.length = ctypes.sizeof(status)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            raise ValueError('Clipify FFT deferred: host memory could not be assessed')
        return status.availPhys, 'unmeasured'
    report = Path('/proc/meminfo').read_text()
    available = re.search(r'^MemAvailable:\s+(\d+) kB', report, re.M)
    if not available:
        raise ValueError('Clipify FFT deferred: host memory could not be assessed')
    return int(available.group(1)) * 1024, 'unmeasured'


def preflight(files):
    sizes = [file.stat().st_size for file in files]
    if any(size == 0 or size % 2 for size in sizes) or sizes[0] > sizes[1]:
        raise ValueError('Clipify alignment requires nonempty int16 mono PCM; clip fits the source window')
    samples = sum(sizes) // 2
    fft_length = 1 << (samples - 1).bit_length()
    # Original numpy float/complex temporaries plus import/process headroom; no weights are loaded.
    estimated = fft_length * 64 + samples * 12 + 64 * 1024 * 1024
    try:
        available, pressure = capacity()
    except (OSError, subprocess.SubprocessError, AttributeError) as error:
        raise ValueError('Clipify FFT deferred: host memory could not be assessed') from error
    if estimated > available:
        raise ValueError('Clipify FFT deferred: estimated working memory exceeds available host memory; '
                         'record this input or supply a smaller corresponding source window')
    return {'estimatedWorkingBytes': estimated, 'availableBytes': available, 'pressure': pressure}
