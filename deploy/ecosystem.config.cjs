/**
 * PM2 설정: 출시 서버에서 우동디 서버를 띄운다 (자세한 순서는 deploy/DEPLOY.md).
 *
 *   NODE24=$(nvm which 24) pm2 start deploy/ecosystem.config.cjs
 *
 * 같은 컴퓨터의 직좌우 서버(jikjwau, 4000)와 나란히 4001에서 돈다. 기록 DB가 node:sqlite를 써서 Node 24로 돌린다.
 * 지도 타일·땅 높이는 server/.env의 MAP_DATA_DIR(직좌우 server/data)에서 같이 읽는다.
 */
module.exports = {
  apps: [
    {
      name: 'udongdi',
      cwd: `${__dirname}/../server`,
      script: 'src/app.ts',
      interpreter: process.env.NODE24 || 'node',
      interpreter_args: '--env-file-if-exists=.env --import tsx',
      env: {
        NODE_ENV: 'production',
        // 바깥에서는 nginx(HTTPS)를 거쳐서만 들어온다
        HOST: '127.0.0.1',
        PORT: '4001',
      },
      // 같은 서버에 다른 서비스도 있어서 메모리를 넘기면 다시 띄운다
      max_memory_restart: '1G',
      autorestart: true,
      time: true,
    },
  ],
}
