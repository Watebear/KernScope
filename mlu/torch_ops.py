"""Small FP32 workload for checking CNPerf per-kernel attribution."""
import torch
import torch_mlu  # Registers the MLU device with PyTorch.


def main():
    x = torch.ones(2048, 2048, device="mlu")
    for _ in range(3):
        s = x + x
        result = x @ s
    torch.mlu.synchronize()
    if not (result.cpu() == 4096).all():
        raise RuntimeError("matrix product verification failed")
    print("PASS")


if __name__ == "__main__":
    main()
