# 출시 서버 배포 (udongdi.kihyuk.site)

직좌우가 돌고 있는 임대 서버(Ubuntu 22.04)에 우동디 서버를 나란히 올리는 순서.
서버에는 이미 nginx(80/443), PM2, Node 24(nvm), 직좌우 서버와 지도 타일이 있다 (직좌우 저장소의 `deploy/DEPLOY.md`).

- 우동디 서버: PM2 이름 `udongdi`, `127.0.0.1:4001` (바깥에서는 nginx를 거쳐서만)
- 직좌우 서버: PM2 이름 `jikjwau`, `127.0.0.1:4000` (건드리지 않는다)
- nginx: `udongdi.kihyuk.site` → `127.0.0.1:4001`, HTTPS(Let's Encrypt)
- **지도 데이터는 따로 쓴다:** 앱은 지도 타일·땅 높이·대한민국 영역도 우동디 서버에서 받는다.
  타일 파일은 새로 만들지 않고, 우동디 서버가 같은 컴퓨터의 직좌우 `server/data` 폴더를 읽는다(`MAP_DATA_DIR`).
  1단계에서 가게 정보가 들어간 우동디 전용 타일을 만들면 `MAP_DATA_DIR`만 비우고 우동디 `server/data`에 새 타일을 둔다.
- 기록 DB(`records.db`: 게스트·연구소 돈·출석·미션)는 우동디 `server/data`에 따로 생긴다. 직좌우 DB와 섞이지 않는다.

명령의 SSH 포트는 `6539`. 직좌우 저장소는 서버의 `/root/jikjwau`에 있다고 본다 (다르면 그 경로로 바꾼다).

---

## 1. DNS

도메인 관리 화면에서 `udongdi.kihyuk.site`의 A 레코드를 직좌우와 같은 서버 IP로 둔다.
퍼졌는지: `nslookup udongdi.kihyuk.site`

## 2. 서버: 코드 받고 의존성 설치

```bash
cd ~
git clone https://github.com/ansrlgur12/udongdi.git udongdi
cd udongdi
nvm exec 24 npm ci -w server -w shared --include-workspace-root
```

> 앱(client) 의존성은 서버에 필요 없어서 빼고 설치한다.

## 3. 서버: 비밀 값과 지도 폴더

```bash
cd ~/udongdi/server
cp .env.example .env
nano .env
```

- `KAKAO_REST_API_KEY`: 장소 검색용 카카오 REST 키. 직좌우와 같은 키를 써도 되고, 카카오 디벨로퍼스에 우동디 앱을 따로 만들어 새 키를 써도 된다 (호출 한도를 따로 세려면 따로).
- `CONTACT_EMAIL`: 개인정보처리방침·지원 페이지에 보일 문의 이메일
- `MAP_DATA_DIR=/root/jikjwau/server/data`

직좌우 타일이 보이는지:

```bash
cat /root/jikjwau/server/data/tiles.json   # {"dir":"tiles-..."}
```

> 땅 높이(`terrain`)도 같은 폴더를 쓴다. 우동디 서버가 처음 가 보는 곳의 땅 높이를 만들면 직좌우 폴더에 같이 쌓인다 (같은 형식이라 두 서버가 함께 쓴다).

## 4. 서버: PM2로 실행

```bash
cd ~/udongdi
nvm use 20                   # pm2는 Node 20 쪽에 깔려 있다
NODE24=$(nvm which 24) pm2 start deploy/ecosystem.config.cjs
pm2 save
curl http://127.0.0.1:4001/health        # {"ok":true}
curl -s http://127.0.0.1:4001/map/region | head -c 100   # 대한민국 영역 JSON이 나오면 타일을 읽는 것
pm2 logs udongdi --lines 20
```

## 5. 서버: nginx + HTTPS

```bash
sudo cp ~/udongdi/deploy/nginx-udongdi.kihyuk.site.conf /etc/nginx/sites-available/udongdi.kihyuk.site
sudo ln -s /etc/nginx/sites-available/udongdi.kihyuk.site /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d udongdi.kihyuk.site
curl https://udongdi.kihyuk.site/health   # {"ok":true}
# 개인정보처리방침: https://udongdi.kihyuk.site/privacy (아직 초안. 출시 전에 다시 고친다)
# 지원 URL: https://udongdi.kihyuk.site/support
# AdMob app-ads.txt: https://udongdi.kihyuk.site/app-ads.txt (스토어 마케팅 URL에 https://udongdi.kihyuk.site 를 적어야 구글이 찾는다)
```

## 6. 앱이 이 서버를 보게

앱은 서버 주소를 이렇게 정한다 (`client/src/api/http.ts`):

- `EXPO_PUBLIC_API_URL`이 있으면 그 주소 (EAS preview·production 빌드는 `client/eas.json`에 `https://udongdi.kihyuk.site`)
- 없으면 Expo를 켠 PC의 IP + 4001 (개발 중에 PC에서 돌리는 서버, 같은 와이파이)

### 개발 중 PC 서버

PC에서 `npm run dev:server`로 우동디 서버를 켠다. 지도 타일은 PC의 직좌우 타일을 같이 쓰면 된다. `server/.env`에:

```
MAP_DATA_DIR=C:\Dev\project_sng\server\data
```

### 개발 중 출시 서버에 붙여 보기 (Expo Go)

1. `client/.env` (git에는 안 올라간다):

   ```
   EXPO_PUBLIC_API_URL=https://udongdi.kihyuk.site
   ```

   끝에 `/`를 붙이지 않는다.
2. `npx expo start -c` 로 캐시를 지우며 다시 켠다 (`EXPO_PUBLIC_` 값은 번들에 박힌다).
3. 되돌릴 때는 그 줄을 지우고 다시 `npx expo start -c`.

## 7. EAS 프로젝트 (처음 한 번)

`client/app.json`의 EAS 프로젝트 id(`extra.eas.projectId`)는 직좌우 것이라 지웠다. 우동디 빌드 전에 client 폴더에서:

```bash
npx eas-cli@latest init     # 우동디 EAS 프로젝트를 만들고 app.json에 projectId를 써 준다
```

---

## 업데이트할 때

```bash
cd ~/udongdi && git pull
nvm exec 24 npm ci -w server -w shared --include-workspace-root
pm2 restart udongdi
```

직좌우 타일을 다시 만들어 올렸으면 (직좌우 `tiles.json`이 바뀌면) 우동디 서버도 `pm2 restart udongdi`로 새 타일을 읽게 한다.
