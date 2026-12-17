import path from 'node:path'

/** 서버가 쓰는 데이터 폴더 (기록 DB 등). git에 없다 */
export const DATA_DIR = path.resolve(import.meta.dirname, '../../data')

/**
 * 지도 타일(tiles.json이 가리키는 폴더)과 땅 높이(terrain)를 읽는 폴더.
 * 비워 두면 DATA_DIR. 출시 서버에서는 같은 컴퓨터에 있는 직좌우 서버의 data 폴더를 가리켜
 * 타일을 새로 만들지 않고 같이 읽는다 (deploy/DEPLOY.md). 기록 DB는 늘 DATA_DIR에 따로 둔다.
 */
export const MAP_DATA_DIR = process.env.MAP_DATA_DIR ? path.resolve(process.env.MAP_DATA_DIR) : DATA_DIR
