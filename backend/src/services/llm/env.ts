// 在模块最早处加载本地环境变量。
// 优先级：启动进程已有变量 > .env.local > .env。
// 显式从 backend 根目录读取，避免启动命令所在目录改变配置加载结果。
import { resolve } from "path";
import { config } from "dotenv";

const backendRoot = resolve(__dirname, "../../..");
config({ path: resolve(backendRoot, ".env.local"), quiet: true });
config({ path: resolve(backendRoot, ".env"), quiet: true });

export {};
