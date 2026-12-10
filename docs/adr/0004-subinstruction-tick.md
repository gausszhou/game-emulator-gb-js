# 子指令级 tick：每次内存访问推进 4 T-cycle

## Status

proposed

CPU 每次总线读/写都消耗 4 T-cycle 并立刻驱动 PPU（每 T-cycle 一个 dot）、Timer、APU；指令内部多出的周期由指令自己补足，`CPU.step()` 返回本指令总 T-cycle 数。

`mem_timing` 已是验收门槛，而 VRAM/OAM 访问阻塞、OAM DMA 的 160 机器周期阻塞、STAT/Timer 中断的落点都只有在这个粒度上才可能正确。代价是周期表必须逐条算准（4/8/12/16/20/24 T-cycle，含条件分支与内部延时）。
