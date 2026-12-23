"""Loads Kokoro-82M. Put k.onnx (model_quantized.onnx) and the voices/*.bin files beside a copy of this file."""
import glob, os, numpy as np
from kokoro_onnx import Kokoro
D = os.path.dirname(os.path.abspath(__file__))
if not os.path.exists(D + '/voices.npz'): np.savez(D + '/voices.npz', **{os.path.basename(f)[:-4]: np.fromfile(f, np.float32).reshape(-1, 1, 256) for f in glob.glob(D + '/voices/*.bin')})
k = Kokoro(D + '/k.onnx', D + '/voices.npz')
