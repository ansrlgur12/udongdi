# server/seed

저장소에 같이 올리는 작은 데이터.

- `osm-shops.json.gz`: OSM 원본에서 뽑은 편의점·마트·대형마트 (1단계 가게 비교용). 출시 서버는 OSM 원본을 못 받아서, PC에서 만들어 git으로 올린다.

  ```
  npm run osm:shops -w server -- <south-korea-latest.osm.pbf 경로>
  ```

  © OpenStreetMap contributors (ODbL)
