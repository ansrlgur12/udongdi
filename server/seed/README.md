# server/seed

저장소에 같이 올리는 작은 데이터.

- `osm-shops.json.gz`: OSM 원본에서 뽑은 편의점·마트 (1단계 가게 비교용, 대형마트는 서버가 건물 넓이로 가른다)
- `osm-parking.json.gz`: 주차장 안 길 토막 (몬스터 길에서 뺀다). `osm-shops`와 같이 만들어진다. 출시 서버는 OSM 원본을 못 받아서, PC에서 만들어 git으로 올린다.

  ```
  npm run osm:shops -w server -- <south-korea-latest.osm.pbf 경로>
  ```

  © OpenStreetMap contributors (ODbL)

- `sbiz-shops.json.gz`: 소상공인시장진흥공단 상가(상권)정보에서 뽑은 편의점·마트·대형마트 (게임 가게 1순위 후보). 공공데이터포털(data.go.kr/data/15083033)에서 받은 zip을 PC에서 돌린다.

  ```
  npm run sbiz:shops -w server -- <받은 zip, 압축 푼 폴더, 또는 csv>
  ```

  출처: 소상공인시장진흥공단, 공공데이터포털
