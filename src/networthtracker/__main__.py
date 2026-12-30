import argparse

import uvicorn


def main():
    parser = argparse.ArgumentParser(prog="networthtracker")
    parser.add_argument("--demo", action="store_true",
                        help="open with made-up sample data; your real data is not touched")
    args = parser.parse_args()

    if args.demo:
        from . import db, demo

        db.DB_PATH = demo.DEMO_DB_PATH.resolve()  # before the server module opens the database
        demo.seed()
        print("Demo mode: sample data only. It resets each time you start it.")
    uvicorn.run("networthtracker.server:app", host="127.0.0.1", port=8000)


if __name__ == "__main__":
    main()
