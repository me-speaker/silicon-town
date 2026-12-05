# Web 模型代理预留入口

阶段 1 由浏览器内的 MockPlatformBridge 提供离线模型。后续代理负责服务端凭据及模型请求，响应进入 src/semantic/evidence.ts 的同一结构校验器。

